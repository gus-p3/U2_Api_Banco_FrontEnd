import { Ionicons } from '@expo/vector-icons';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Image, Platform, StyleSheet, Text, View } from 'react-native';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const appLogo = require('../../../../assets/icon.png');

import { toAppError } from '@/core/errors/toAppError';
import { colors, radii, shadows, spacing, typography } from '@/shared/theme';
import { AppModal, Button, Card, Input, Loader, Screen } from '@/shared/ui';

import { authDeps } from '../di';
import type { AuthChallenge } from '../domain/entities';
import {
  cancel2faChallenge,
  changeVerificationEmail,
  poll2faChallengeStatus,
  request2faMobileFingerprint,
  send2faEmailCode,
  signInWithBiometrics,
  signInWithPasswordChallenge,
  verifyEmailOrLoginCode,
} from './authActions';
import { type LoginFormValues, loginSchema } from './loginSchema';
import { useSessionStore } from './sessionStore';

export function LoginScreen() {
  const router = useRouter();
  const isWeb = Platform.OS === 'web';
  const endReason = useSessionStore((s) => s.endReason);
  const [serverError, setServerError] = useState<string | null>(null);
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricEmail, setBiometricEmail] = useState<string | null>(null);
  const [bioLoading, setBioLoading] = useState(false);

  // Estado del desafío 2FA / verificación por correo o huella remota
  const [challenge, setChallenge] = useState<AuthChallenge | null>(null);
  const [codeSent, setCodeSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpTouched, setOtpTouched] = useState(false);
  const [verifyingCode, setVerifyingCode] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [waitingBiometric, setWaitingBiometric] = useState(false);
  const [challengeFeedback, setChallengeFeedback] = useState<string | null>(null);
  const [changeEmailOpen, setChangeEmailOpen] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [newEmailError, setNewEmailError] = useState<string | null>(null);
  const [changingEmail, setChangingEmail] = useState(false);

  const {
    control,
    handleSubmit,
    setValue,
    getValues,
    trigger,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    mode: 'onChange',
    reValidateMode: 'onChange',
    defaultValues: { email: '', password: '' },
  });

  useEffect(() => {
    void (async () => {
      const [avail, lastEmail] = await Promise.all([
        authDeps.biometrics.isAvailable(),
        authDeps.store.getLastEmail(),
      ]);
      setBiometricAvailable(avail);
      if (lastEmail) {
        setValue('email', lastEmail, { shouldValidate: true });
        const secret = await authDeps.store.getBiometricSecret(lastEmail);
        if (secret) setBiometricEmail(lastEmail);
      }
    })();
  }, [setValue]);

  // Polling cuando Web espera autorización con huella digital desde Android
  useEffect(() => {
    if (!challenge || !waitingBiometric) return;
    let active = true;
    const timer = setInterval(async () => {
      try {
        const status = await poll2faChallengeStatus(challenge.challengeId, challenge.pollToken);
        if (!active) return;
        if (status.estado === 'CONSUMIDO' || status.authResponse?.token) {
          clearInterval(timer);
          setWaitingBiometric(false);
          setChallenge(null);
        } else if (status.estado === 'RECHAZADO') {
          clearInterval(timer);
          setWaitingBiometric(false);
          setServerError('El inicio de sesión fue rechazado desde tu dispositivo Android.');
        } else if (status.estado === 'EXPIRADO') {
          clearInterval(timer);
          setWaitingBiometric(false);
          setServerError('La solicitud de acceso expiró. Intenta iniciar sesión nuevamente.');
        } else if (status.estado === 'CANCELADO') {
          clearInterval(timer);
          setWaitingBiometric(false);
        }
      } catch {
        // Reintenta en el siguiente intervalo
      }
    }, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [challenge, waitingBiometric]);

  const onSubmit = async (values: LoginFormValues) => {
    setServerError(null);
    setChallengeFeedback(null);
    try {
      const outcome = await signInWithPasswordChallenge(values.email, values.password);
      if (outcome.kind === 'challenge') {
        setChallenge(outcome.challenge);
        setCodeSent(outcome.challenge.codeSent);
        setOtpCode('');
        setOtpTouched(false);
        setWaitingBiometric(false);
        if (outcome.challenge.codeSent) {
          setChallengeFeedback(
            outcome.challenge.purpose === 'EMAIL_VERIFICATION'
              ? `Enviamos un código de 6 dígitos a ${outcome.challenge.email} para verificar tu cuenta.`
              : `Enviamos un código de 6 dígitos a ${outcome.challenge.email}.`,
          );
        } else if (Platform.OS === 'web' && outcome.challenge.availableMethods.includes('TOTP_CODE')) {
          setChallengeFeedback('Introduce el código de 6 dígitos de tu app Google Authenticator.');
        }
      }
    } catch (e) {
      setServerError(toAppError(e).message);
    }
  };

  const handleSendEmailCode = async () => {
    if (!challenge) return;
    setServerError(null);
    setChallengeFeedback(null);
    setSendingCode(true);
    try {
      await send2faEmailCode(challenge.challengeId, challenge.pollToken);
      setCodeSent(true);
      setWaitingBiometric(false);
      setChallengeFeedback(`Enviamos un código de 6 dígitos a ${challenge.email}.`);
    } catch (e) {
      setServerError(toAppError(e).message);
    } finally {
      setSendingCode(false);
    }
  };

  const handleRequestMobileFingerprint = async () => {
    if (!challenge) return;
    setServerError(null);
    setChallengeFeedback(null);
    setSendingCode(true);
    try {
      await request2faMobileFingerprint(challenge.challengeId, challenge.pollToken);
      setWaitingBiometric(true);
      setChallengeFeedback(
        'Notificación enviada a tu celular Android. Abre la app y coloca tu huella digital.',
      );
    } catch (e) {
      setServerError(toAppError(e).message);
    } finally {
      setSendingCode(false);
    }
  };

  const handleVerifyCode = async () => {
    if (!challenge) return;
    setOtpTouched(true);
    if (!/^[0-9]{6}$/.test(otpCode.trim())) {
      setServerError('Introduce los 6 dígitos del código enviado a tu correo.');
      return;
    }
    setServerError(null);
    setVerifyingCode(true);
    try {
      await verifyEmailOrLoginCode(challenge.challengeId, challenge.pollToken, otpCode);
      setChallenge(null);
    } catch (e) {
      setServerError(toAppError(e).message);
    } finally {
      setVerifyingCode(false);
    }
  };

  const handleCancelChallenge = async () => {
    if (challenge) {
      await cancel2faChallenge(challenge.challengeId, challenge.pollToken);
    }
    setChallenge(null);
    setWaitingBiometric(false);
    setCodeSent(false);
    setOtpCode('');
    setOtpTouched(false);
    setServerError(null);
    setChallengeFeedback(null);
  };

  const onBiometricPress = async () => {
    const rawEmail = getValues('email') || biometricEmail || '';
    if (!getValues('email') && biometricEmail) {
      setValue('email', biometricEmail, { shouldValidate: true });
    }
    const validEmail = await trigger('email');
    const parsed = loginSchema.shape.email.safeParse(rawEmail);
    if (!validEmail || !parsed.success) {
      setServerError('Ingresa un correo electrónico válido para usar el acceso con huella digital.');
      return;
    }
    setServerError(null);
    setBioLoading(true);
    try {
      await signInWithBiometrics(parsed.data);
    } catch (e) {
      setServerError(toAppError(e).message);
    } finally {
      setBioLoading(false);
    }
  };

  const otpLiveError =
    otpTouched && otpCode.length > 0 && otpCode.length < 6
      ? 'El código debe tener exactamente 6 dígitos numéricos.'
      : undefined;

  if (challenge) {
    const isAccountVerify = challenge.purpose === 'EMAIL_VERIFICATION';
    const hasTotp = challenge.availableMethods.includes('TOTP_CODE');
    const supportsRemoteBio =
      isWeb && !isAccountVerify && challenge.availableMethods.includes('MOBILE_BIOMETRIC');
    const showEmailOtpInput = (!isWeb || isAccountVerify) && codeSent && !waitingBiometric;

    return (
      <Screen>
        <View style={styles.brand}>
          <View style={styles.badge}>
            <Ionicons
              name={waitingBiometric ? 'finger-print' : hasTotp ? 'shield-checkmark-outline' : 'mail-open-outline'}
              size={28}
              color={colors.textOnPrimary}
            />
          </View>
          <View style={styles.pillTag}>
            <Text style={styles.pillTagText}>
              {isAccountVerify
                ? 'VERIFICACIÓN DE CUENTA'
                : hasTotp
                  ? 'GOOGLE AUTHENTICATOR'
                  : 'VERIFICACIÓN EN 2 PASOS'}
            </Text>
          </View>
          <Text style={styles.title}>
            {isAccountVerify ? 'Verifica tu cuenta' : 'Confirma tu inicio de sesión'}
          </Text>
          <Text style={styles.subtitle}>
            {isAccountVerify
              ? `Para verificar tu cuenta creada (${challenge.email}), introduce el código de 6 dígitos que enviamos a tu correo.`
              : isWeb
                ? hasTotp
                  ? `Ingresa el código dinámico de 6 dígitos de tu aplicación Google Authenticator para ${challenge.email}.`
                  : `Google Authenticator no está configurado en tu cuenta móvil. Autoriza tu acceso usando tu huella digital en Android.`
                : `Enviamos un código de 6 dígitos a ${challenge.email} para autorizar este acceso.`}
          </Text>
        </View>

        <Card style={styles.formCard}>
          {isWeb && !isAccountVerify ? (
            hasTotp ? (
              !waitingBiometric ? (
                <>
                  <Input
                    label="Código de Google Authenticator (6 dígitos)"
                    placeholder="000000"
                    keyboardType="number-pad"
                    autoComplete="one-time-code"
                    textContentType="oneTimeCode"
                    maxLength={6}
                    value={otpCode}
                    onBlur={() => setOtpTouched(true)}
                    onChangeText={(txt) => {
                      setOtpCode(txt.replace(/[^0-9]/g, ''));
                      setOtpTouched(true);
                      setServerError(null);
                    }}
                    error={otpLiveError}
                  />

                  <Button
                    title="Verificar código y entrar"
                    loading={verifyingCode}
                    onPress={() => void handleVerifyCode()}
                  />

                  {supportsRemoteBio ? (
                    <Button
                      title="Autorizar con la huella de mi teléfono"
                      variant="outline"
                      loading={sendingCode && waitingBiometric}
                      onPress={() => void handleRequestMobileFingerprint()}
                    />
                  ) : null}
                </>
              ) : null
            ) : !waitingBiometric ? (
              supportsRemoteBio ? (
                <View style={styles.methodBox}>
                  <Text style={styles.methodTitle}>Autorización requerida</Text>
                  <Text style={styles.infoNoteText}>
                    Google Authenticator no está habilitado desde tu app móvil. Por políticas de seguridad, en Web únicamente se permite iniciar sesión con la huella digital.
                  </Text>
                  <Button
                    title="Autorizar con la huella de mi teléfono"
                    variant="primary"
                    loading={sendingCode && waitingBiometric}
                    onPress={() => void handleRequestMobileFingerprint()}
                  />
                </View>
              ) : (
                <View style={styles.infoNote}>
                  <Ionicons name="alert-circle-outline" size={20} color={colors.danger} />
                  <Text style={styles.infoNoteText}>
                    Google Authenticator no está habilitado y no cuentas con huella digital registrada en tu teléfono Android. Ingresa a la app móvil en tu celular para activar al menos uno de estos métodos de acceso antes de entrar en Web.
                  </Text>
                </View>
              )
            ) : null
          ) : null}

          {waitingBiometric ? (
            <View style={styles.waitingBox}>
              <Ionicons name="finger-print" size={34} color={colors.primary} />
              <Text style={styles.waitingTitle}>Esperando autorización en tu teléfono</Text>
              <Text style={styles.waitingText}>
                Abre la notificación en tu app Android y coloca tu huella digital para entrar en Web.
              </Text>
              <Loader message="Esperando confirmación biométrica..." />
              {hasTotp ? (
                <Button
                  title="Prefiero usar código de Google Authenticator"
                  variant="outline"
                  onPress={() => {
                    setWaitingBiometric(false);
                    setServerError(null);
                    setChallengeFeedback(null);
                  }}
                />
              ) : null}
            </View>
          ) : null}

          {showEmailOtpInput ? (
            <>
              <Input
                label="Código de verificación (6 dígitos)"
                placeholder="000000"
                keyboardType="number-pad"
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
                maxLength={6}
                value={otpCode}
                onBlur={() => setOtpTouched(true)}
                onChangeText={(txt) => {
                  setOtpCode(txt.replace(/[^0-9]/g, ''));
                  setOtpTouched(true);
                  setServerError(null);
                }}
                error={otpLiveError}
              />

              <Button
                title="Verificar código y entrar"
                loading={verifyingCode}
                onPress={() => void handleVerifyCode()}
              />

              <Button
                title="Reenviar código al correo"
                variant="outline"
                loading={sendingCode}
                onPress={() => void handleSendEmailCode()}
              />

              {isAccountVerify ? (
                <Button
                  title="¿Te equivocaste de correo? Cambiar correo"
                  variant="ghost"
                  onPress={() => {
                    setNewEmail(challenge.email);
                    setNewEmailError(null);
                    setChangeEmailOpen(true);
                  }}
                />
              ) : null}
            </>
          ) : null}

          {challengeFeedback ? (
            <View style={styles.infoNote}>
              <Ionicons name="checkmark-circle-outline" size={18} color={colors.primary} />
              <Text style={styles.infoNoteText}>{challengeFeedback}</Text>
            </View>
          ) : null}

          {serverError ? (
            <View style={styles.errorBox} accessibilityRole="alert">
              <Text style={styles.errorText}>{serverError}</Text>
            </View>
          ) : null}

          <Button
            title="Cancelar y volver"
            variant="ghost"
            onPress={() => void handleCancelChallenge()}
          />
        </Card>

        <AppModal
          visible={changeEmailOpen}
          title="Cambiar correo electrónico"
          message="Ingresa tu correo correcto. Actualizaremos tu cuenta sin volver a llenar el formulario y te enviaremos un nuevo código de 6 dígitos."
          onRequestClose={() => {
            if (!changingEmail) setChangeEmailOpen(false);
          }}
          actions={
            <>
              <Button
                title="Guardar correo y enviar código"
                loading={changingEmail}
                onPress={() => {
                  void (async () => {
                    const trimmed = newEmail.trim().toLowerCase();
                    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
                      setNewEmailError('Ingresa un correo electrónico válido.');
                      return;
                    }
                    setNewEmailError(null);
                    setChangingEmail(true);
                    setServerError(null);
                    try {
                      const res = await changeVerificationEmail(
                        challenge.challengeId,
                        challenge.pollToken,
                        trimmed,
                      );
                      const updated = res.email ?? trimmed;
                      setChallenge((prev) => (prev ? { ...prev, email: updated } : prev));
                      setValue('email', updated, { shouldValidate: true });
                      setOtpCode('');
                      setOtpTouched(false);
                      setChangeEmailOpen(false);
                      setChallengeFeedback(
                        `Actualizamos tu correo a ${updated} y enviamos un nuevo código de 6 dígitos.`,
                      );
                    } catch (e) {
                      setChangeEmailOpen(false);
                      setServerError(toAppError(e).message);
                    } finally {
                      setChangingEmail(false);
                    }
                  })();
                }}
              />
              <Button
                title="Cancelar"
                variant="ghost"
                disabled={changingEmail}
                onPress={() => setChangeEmailOpen(false)}
              />
            </>
          }
        >
          <Input
            label="Nuevo correo electrónico"
            placeholder="tu.correo@ejemplo.com"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            value={newEmail}
            onChangeText={(txt) => {
              setNewEmail(txt);
              setNewEmailError(null);
            }}
            error={newEmailError ?? undefined}
          />
        </AppModal>
      </Screen>
    );
  }

  return (
    <Screen>
      <View style={styles.brand}>
        <View style={styles.logoWrap}>
          <Image source={appLogo} style={styles.logoImage} resizeMode="cover" />
        </View>
        <View style={styles.pillTag}>
          <Text style={styles.pillTagText}>FINTECH DIGITAL</Text>
        </View>
        <Text style={styles.title}>Banco Digital</Text>
        <Text style={styles.subtitle}>Tu dinero, pagos y recargas al instante</Text>
      </View>

      {endReason === 'inactivity' ? (
        <View style={styles.bannerWarn} accessibilityRole="alert">
          <Text style={styles.bannerWarnText}>
            Tu sesión se cerró por inactividad de 5 minutos. Inicia sesión nuevamente.
          </Text>
        </View>
      ) : null}

      <Card style={styles.formCard}>
        <Controller
          control={control}
          name="email"
          render={({ field: { onChange, onBlur, value } }) => (
            <Input
              label="Correo electrónico"
              placeholder="nombre@correo.com"
              keyboardType="email-address"
              autoComplete="email"
              maxLength={100}
              value={value}
              onBlur={onBlur}
              onChangeText={onChange}
              error={errors.email?.message}
            />
          )}
        />

        <Controller
          control={control}
          name="password"
          render={({ field: { onChange, onBlur, value } }) => (
            <Input
              label="Contraseña"
              placeholder="••••••••••••"
              secureTextEntry
              autoComplete="password"
              maxLength={100}
              value={value}
              onBlur={onBlur}
              onChangeText={onChange}
              error={errors.password?.message}
            />
          )}
        />

        {serverError ? (
          <View style={styles.errorBox} accessibilityRole="alert">
            <Text style={styles.errorText}>{serverError}</Text>
          </View>
        ) : null}

        <Button
          title="Iniciar sesión"
          loading={isSubmitting}
          onPress={() => void handleSubmit(onSubmit)()}
        />

        {Platform.OS !== 'web' && biometricAvailable ? (
          <Button
            title={
              biometricEmail ? `Entrar con huella (${biometricEmail})` : 'Entrar con huella digital'
            }
            variant="outline"
            loading={bioLoading}
            onPress={() => void onBiometricPress()}
          />
        ) : null}
      </Card>

      <Button
        title="¿Aún no eres cliente? Abre tu cuenta"
        variant="ghost"
        onPress={() => router.push('/(auth)/register')}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  brand: { alignItems: 'center', gap: spacing.xs, marginTop: spacing.xl },
  logoWrap: {
    width: 88,
    height: 88,
    borderRadius: radii.xl,
    marginBottom: spacing.xs,
    ...shadows.hero,
  },
  logoImage: {
    width: 88,
    height: 88,
    borderRadius: radii.xl,
  },
  badge: {
    width: 64,
    height: 64,
    borderRadius: radii.lg,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
    ...shadows.hero,
  },
  pillTag: {
    backgroundColor: colors.primarySoft,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    borderRadius: radii.pill,
  },
  pillTagText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
    letterSpacing: 1,
  },
  title: { ...typography.title, color: colors.text, textAlign: 'center' },
  subtitle: { ...typography.body, color: colors.textMuted, textAlign: 'center' },
  formCard: { gap: spacing.lg },
  methodBox: { gap: spacing.sm },
  methodTitle: { ...typography.subheading, color: colors.text, fontWeight: '700' },
  infoNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.primarySoft,
    borderRadius: radii.md,
    padding: spacing.md,
  },
  infoNoteText: { ...typography.caption, color: colors.primary, flex: 1, lineHeight: 18 },
  waitingBox: {
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radii.md,
    padding: spacing.lg,
  },
  waitingTitle: { ...typography.subheading, color: colors.text, fontWeight: '700', textAlign: 'center' },
  waitingText: { ...typography.caption, color: colors.textMuted, textAlign: 'center', lineHeight: 18 },
  errorBox: {
    backgroundColor: colors.dangerBg,
    borderRadius: radii.md,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  errorText: { ...typography.caption, color: colors.danger },
  bannerWarn: {
    backgroundColor: colors.warningBg,
    borderRadius: radii.md,
    padding: spacing.md,
  },
  bannerWarnText: { ...typography.caption, color: colors.warning, fontWeight: '600' },
});
