import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Platform, StyleSheet, Text, View } from 'react-native';

import { toAppError } from '@/core/errors/toAppError';
import { formatCurrency, formatDateTime, initials } from '@/core/utils/format';
import { useCustomer } from '@/features/accounts/presentation/hooks';
import { authDeps } from '@/features/auth/di';
import {
  activateBiometrics,
  activateGoogleAuthenticator,
  deactivateBiometrics,
  deactivateGoogleAuthenticator,
  getGoogleAuthenticatorStatus,
  setupGoogleAuthenticator,
  signOut,
} from '@/features/auth/presentation/authActions';
import type { TotpSetupResponseDto, TotpStatusResponseDto } from '@/features/auth/data/dto';
import { useSessionStore } from '@/features/auth/presentation/sessionStore';
import { colors, radii, spacing, typography } from '@/shared/theme';
import { Button, Card, Input, Loader, Screen } from '@/shared/ui';

export function ProfileScreen() {
  const router = useRouter();
  const session = useSessionStore((s) => s.session);
  const remaining = useSessionStore((s) => s.remainingSeconds);
  const { data: customer, isLoading } = useCustomer();

  const [bioSupported, setBioSupported] = useState(false);
  const [localEnrolled, setLocalEnrolled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [totpStatus, setTotpStatus] = useState<TotpStatusResponseDto | null>(null);
  const [totpSetup, setTotpSetup] = useState<TotpSetupResponseDto | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [totpBusy, setTotpBusy] = useState(false);
  const [totpFeedback, setTotpFeedback] = useState<string | null>(null);
  const [totpError, setTotpError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const avail = await authDeps.biometrics.isAvailable();
      setBioSupported(avail);
      if (session?.email) {
        const s = await authDeps.store.getBiometricSecret(session.email);
        setLocalEnrolled(!!s);
      }
      try {
        const st = await getGoogleAuthenticatorStatus();
        setTotpStatus(st);
      } catch {
        // Silencioso en caso de error
      }
    })();
  }, [session?.email]);

  const handleStartTotpSetup = async () => {
    setTotpError(null);
    setTotpFeedback(null);
    setTotpBusy(true);
    try {
      const setup = await setupGoogleAuthenticator();
      setTotpSetup(setup);
      setTotpCode('');
    } catch (e) {
      setTotpError(toAppError(e).message);
    } finally {
      setTotpBusy(false);
    }
  };

  const handleActivateTotp = async () => {
    if (!/^[0-9]{6}$/.test(totpCode.trim())) {
      setTotpError('Introduce los 6 dígitos que muestra tu app Google Authenticator.');
      return;
    }
    setTotpError(null);
    setTotpBusy(true);
    try {
      const res = await activateGoogleAuthenticator(totpCode.trim());
      setTotpStatus(res);
      setTotpSetup(null);
      setTotpFeedback('¡Google Authenticator activado con éxito! Ya puedes usarlo para ingresar en Web.');
    } catch (e) {
      setTotpError(toAppError(e).message);
    } finally {
      setTotpBusy(false);
    }
  };

  const handleDeactivateTotp = async () => {
    setTotpError(null);
    setTotpFeedback(null);
    setTotpBusy(true);
    try {
      const res = await deactivateGoogleAuthenticator();
      setTotpStatus(res);
      setTotpSetup(null);
      setTotpFeedback('Google Authenticator desactivado.');
    } catch (e) {
      setTotpError(toAppError(e).message);
    } finally {
      setTotpBusy(false);
    }
  };

  const handleToggleBio = async () => {
    setFeedback(null);
    setBusy(true);
    try {
      if (localEnrolled) {
        await deactivateBiometrics();
        setLocalEnrolled(false);
        setFeedback('Huella desvinculada de este dispositivo.');
      } else {
        await activateBiometrics();
        setLocalEnrolled(true);
        setFeedback('Huella activada correctamente para iniciar sesión y autorizar pagos.');
      }
    } catch (e) {
      setFeedback(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Text style={styles.title}>Perfil y seguridad</Text>

      {isLoading ? (
        <Loader message="Cargando perfil..." />
      ) : (
        <Card style={styles.headerCard}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initials(customer?.fullName ?? session?.email)}</Text>
          </View>
          <View style={styles.headerInfo}>
            <Text style={styles.name}>{customer?.fullName ?? 'Cliente'}</Text>
            <Text style={styles.meta}>{customer?.email ?? session?.email}</Text>
            {customer?.curp ? <Text style={styles.meta}>CURP: {customer.curp}</Text> : null}
            {customer?.rfc ? <Text style={styles.meta}>RFC: {customer.rfc}</Text> : null}
          </View>
        </Card>
      )}

      {customer ? (
        <Card style={styles.card}>
          <View style={styles.sectionHeader}>
            <Text style={styles.section}>Datos de contacto, domicilio y empleo</Text>
            <Button
              title="Editar"
              variant="outline"
              fullWidth={false}
              onPress={() => router.push('/profile/edit')}
            />
          </View>
          <InfoRow label="Teléfono móvil" value={customer.mobilePhone ?? '—'} />
          {customer.alternativePhone ? (
            <InfoRow label="Teléfono alternativo" value={customer.alternativePhone} />
          ) : null}
          <InfoRow label="Domicilio" value={customer.address ?? '—'} />
          <InfoRow
            label="Profesión / Ocupación"
            value={customer.professionName ?? customer.occupation ?? '—'}
          />
          <InfoRow label="Empresa" value={customer.company ?? '—'} />
          {customer.monthlyIncome != null ? (
            <InfoRow label="Ingreso mensual" value={formatCurrency(customer.monthlyIncome)} />
          ) : null}
          <InfoRow
            label="Monto de operación (límite)"
            value={customer.operationAmountLabel ?? 'Sin límite configurado'}
          />
          {customer.genderName ? <InfoRow label="Género" value={customer.genderName} /> : null}
          {customer.nationalityName ? (
            <InfoRow label="Nacionalidad" value={customer.nationalityName} />
          ) : null}
          {customer.maritalStatusName ? (
            <InfoRow label="Estado civil" value={customer.maritalStatusName} />
          ) : null}
        </Card>
      ) : null}

      <Card style={styles.card}>
        <Text style={styles.section}>Seguridad y sesión</Text>
        <InfoRow label="Método de acceso actual" value={session?.authMethod ?? '—'} />
        <InfoRow
          label="Último acceso"
          value={session?.lastLoginAt ? formatDateTime(session.lastLoginAt) : 'Sesión actual'}
        />
        <InfoRow
          label="Tiempo restante de la sesión"
          value={remaining !== null ? `${remaining} s` : '—'}
        />

        {Platform.OS === 'web' ? (
          <Text style={styles.hint}>
            El enrolamiento de huella digital está disponible desde la aplicación Android.
          </Text>
        ) : bioSupported ? (
          <Button
            title={
              localEnrolled
                ? 'Desactivar huella en este dispositivo'
                : 'Activar acceso y pagos con huella'
            }
            variant={localEnrolled ? 'outline' : 'secondary'}
            loading={busy}
            onPress={() => void handleToggleBio()}
          />
        ) : (
          <Text style={styles.hint}>
            Configura una huella en los ajustes de tu dispositivo Android para habilitar biometría.
          </Text>
        )}

        {feedback ? <Text style={styles.feedback}>{feedback}</Text> : null}
      </Card>

      <Card style={styles.card}>
        <View style={styles.sectionHeader}>
          <Text style={styles.section}>Google Authenticator (2FA)</Text>
          <View style={styles.pillTag}>
            <Text style={styles.pillTagText}>
              {totpStatus?.totpEnabled ? 'ACTIVADO' : 'NO ACTIVADO'}
            </Text>
          </View>
        </View>

        <InfoRow
          label="Estado de autenticador"
          value={totpStatus?.totpEnabled ? 'Habilitado' : 'Deshabilitado'}
        />

        {totpStatus?.totpEnabled ? (
          <>
            <Text style={styles.hint}>
              Tu cuenta tiene activo Google Authenticator. Al iniciar sesión en Web deberás introducir los 6 dígitos de tu app.
            </Text>
            <Button
              title="Desactivar Google Authenticator"
              variant="outline"
              loading={totpBusy}
              onPress={() => void handleDeactivateTotp()}
            />
          </>
        ) : totpSetup ? (
          <View style={styles.totpSetupBox}>
            <Text style={styles.totpStepTitle}>Escanea el código QR:</Text>
            <View style={styles.qrContainer}>
              <Image
                source={{
                  uri:
                    totpSetup.qrCodeDataUrl ||
                    `https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=${encodeURIComponent(totpSetup.otpauthUri)}`,
                }}
                style={styles.qrImage}
                resizeMode="contain"
                accessibilityLabel="Código QR para Google Authenticator"
              />
              <Text style={styles.qrCaption}>
                Abre Google Authenticator, toca «+» y selecciona «Escanear código QR».
              </Text>
            </View>

            <Text style={styles.totpStepTitle}>O ingresa la clave manualmente:</Text>
            <View style={styles.secretBox}>
              <Text selectable style={styles.secretKeyText}>{totpSetup.secret}</Text>
            </View>
            <Text style={styles.totpStepText}>
              Escribe el código de 6 dígitos que muestra Google Authenticator para confirmar:
            </Text>

            <Input
              label="Código de 6 dígitos"
              placeholder="000000"
              keyboardType="number-pad"
              maxLength={6}
              value={totpCode}
              onChangeText={(t) => {
                setTotpCode(t.replace(/[^0-9]/g, ''));
                setTotpError(null);
              }}
            />

            <Button
              title="Confirmar y activar"
              loading={totpBusy}
              onPress={() => void handleActivateTotp()}
            />
            <Button
              title="Cancelar"
              variant="ghost"
              onPress={() => setTotpSetup(null)}
            />
          </View>
        ) : (
          <>
            <Text style={styles.hint}>
              Configura Google Authenticator en tu celular para generar códigos de 6 dígitos al iniciar sesión en Web.
            </Text>
            <Button
              title="Configurar Google Authenticator"
              variant="secondary"
              loading={totpBusy}
              onPress={() => void handleStartTotpSetup()}
            />
          </>
        )}

        {totpFeedback ? <Text style={styles.feedback}>{totpFeedback}</Text> : null}
        {totpError ? <Text style={styles.errorText}>{totpError}</Text> : null}
      </Card>

      <Button title="Cerrar sesión segura" variant="danger" onPress={() => void signOut()} />
    </Screen>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  title: { ...typography.title, color: colors.text },
  headerCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  avatar: {
    width: 60,
    height: 60,
    borderRadius: radii.lg,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { ...typography.heading, color: colors.textOnPrimary },
  headerInfo: { flex: 1, gap: 2 },
  name: { ...typography.subheading, color: colors.text, fontWeight: '700' },
  meta: { ...typography.caption, color: colors.textMuted },
  card: { gap: spacing.sm },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  section: { ...typography.subheading, color: colors.text, fontWeight: '700', flex: 1 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md },
  rowLabel: { ...typography.caption, color: colors.textMuted },
  rowValue: {
    ...typography.body,
    color: colors.text,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right',
  },
  hint: { ...typography.caption, color: colors.textMuted },
  feedback: { ...typography.caption, color: colors.primary, fontWeight: '600' },
  errorText: { ...typography.caption, color: colors.danger, fontWeight: '600' },
  pillTag: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceMuted,
  },
  pillTagText: { ...typography.caption, fontWeight: '700', color: colors.primary },
  totpSetupBox: { gap: spacing.xs, marginTop: spacing.xs },
  totpStepTitle: { ...typography.body, fontWeight: '700', color: colors.text },
  totpStepText: { ...typography.caption, color: colors.text },
  secretBox: {
    padding: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    marginVertical: spacing.xs,
  },
  secretKeyText: {
    ...typography.subheading,
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    letterSpacing: 2,
    color: colors.primary,
    fontWeight: '700',
  },
  qrContainer: {
    alignItems: 'center',
    padding: spacing.md,
    backgroundColor: '#FFFFFF',
    borderRadius: radii.md,
    marginVertical: spacing.xs,
    borderWidth: 1,
    borderColor: colors.border,
  },
  qrImage: {
    width: 200,
    height: 200,
  },
  qrCaption: {
    ...typography.caption,
    color: colors.textMuted,
    textAlign: 'center',
    marginTop: spacing.xs,
  },
});
