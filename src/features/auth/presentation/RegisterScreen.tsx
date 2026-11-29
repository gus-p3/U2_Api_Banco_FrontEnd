import { Ionicons } from '@expo/vector-icons';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { StyleSheet, Text, View } from 'react-native';

import { toAppError } from '@/core/errors/toAppError';
import { http } from '@/core/http/client';
import { calculateCurp, calculateRfc } from '@/core/utils/curpRfc';
import { sanitizeDecimalAmount } from '@/core/validation/validators';
import {
  useGenders,
  useMaritalStatuses,
  useMunicipalities,
  useNationalities,
  useOperationAmounts,
  useProfessions,
  useStates,
} from '@/features/catalogs/presentation/hooks';
import { colors, radii, spacing, typography } from '@/shared/theme';
import {
  AppModal,
  BirthDatePickerField,
  Button,
  Card,
  Input,
  Loader,
  Screen,
  SelectField,
} from '@/shared/ui';

import type { AuthResponseDto } from '../data/dto';
import { toAuthChallenge } from '../data/mappers';
import type { AuthChallenge } from '../domain/entities';
import {
  changeVerificationEmail,
  send2faEmailCode,
  signInWithPasswordChallenge,
  verifyEmailOrLoginCode,
} from './authActions';
import { type RegisterFormValues, registerSchema } from './registerSchema';

const sanitizeLettersOnly = (txt: string) => txt.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ ]/g, '');
const sanitizeCurp = (txt: string) => txt.toUpperCase().replace(/[^A-Z0-9]/g, '');
const sanitizeRfc = (txt: string) => txt.toUpperCase().replace(/[^A-ZÑ&0-9]/g, '');

const STEPS: Array<{
  title: string;
  subtitle: string;
  fields: Array<keyof RegisterFormValues>;
}> = [
  {
    title: 'Datos personales',
    subtitle: 'Cuéntanos sobre ti. Debes ser mayor de 18 años.',
    fields: [
      'name',
      'secondName',
      'lastName',
      'secondLastName',
      'birthDate',
      'idGender',
      'birthStateCode',
      'idNationality',
      'idMaritalStatus',
    ],
  },
  {
    title: 'Identificación y contacto',
    subtitle: 'Calculamos tu CURP y RFC automáticamente; revísalos y completa tu contacto.',
    fields: ['curp', 'rfc', 'email', 'mobilePhone'],
  },
  {
    title: 'Domicilio',
    subtitle: 'Selecciona tu entidad, municipio y dirección actual.',
    fields: ['claveEntidad', 'idMunicipality', 'street', 'exteriorNumber', 'neighborhood', 'postalCode'],
  },
  {
    title: 'Empleo, monto de operación y seguridad',
    subtitle: 'Último paso para activar tu cuenta bancaria digital.',
    fields: [
      'idProfession',
      'company',
      'idOperationAmount',
      'monthlyIncome',
      'password',
      'confirmPassword',
    ],
  },
];

export function RegisterScreen() {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [verificationChallenge, setVerificationChallenge] = useState<AuthChallenge | null>(null);
  const [verificationCode, setVerificationCode] = useState('');
  const [codeTouched, setCodeTouched] = useState(false);
  const [verifyingCode, setVerifyingCode] = useState(false);
  const [resendingCode, setResendingCode] = useState(false);
  const [verificationNotice, setVerificationNotice] = useState<string | null>(null);
  const [changeEmailOpen, setChangeEmailOpen] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [newEmailError, setNewEmailError] = useState<string | null>(null);
  const [changingEmail, setChangingEmail] = useState(false);
  const [curpSuffix, setCurpSuffix] = useState('');
  const [rfcSuffix, setRfcSuffix] = useState('');
  const [submitModal, setSubmitModal] = useState<{
    status: 'idle' | 'loading' | 'success' | 'error';
    title: string;
    message: string;
    challenge?: AuthChallenge | null;
  }>({ status: 'idle', title: '', message: '', challenge: null });

  const genders = useGenders();
  const nationalities = useNationalities();
  const marital = useMaritalStatuses();
  const states = useStates();
  const professions = useProfessions();
  const operationAmounts = useOperationAmounts();

  const {
    control,
    handleSubmit,
    watch,
    setValue,
    clearErrors,
    trigger,
    getFieldState,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    mode: 'onChange',
    reValidateMode: 'onChange',
    defaultValues: {
      name: '',
      secondName: '',
      lastName: '',
      secondLastName: '',
      birthDate: '',
      birthStateCode: '',
      curp: '',
      rfc: '',
      idGender: 0,
      idNationality: 0,
      idMaritalStatus: 0,
      email: '',
      mobilePhone: '',
      street: '',
      exteriorNumber: '',
      neighborhood: '',
      claveEntidad: '',
      idMunicipality: 0,
      postalCode: '',
      idProfession: 0,
      occupation: '',
      idOperationAmount: 0,
      company: '',
      monthlyIncome: '',
      password: '',
      confirmPassword: '',
    },
  });

  const watchedName = watch('name');
  const watchedSecondName = watch('secondName');
  const watchedLastName = watch('lastName');
  const watchedSecondLastName = watch('secondLastName');
  const watchedBirthDate = watch('birthDate');
  const watchedGenderId = watch('idGender');
  const watchedBirthStateCode = watch('birthStateCode');
  const selectedState = watch('claveEntidad');
  const passwordValue = watch('password');
  const confirmPasswordValue = watch('confirmPassword');
  const municipalities = useMunicipalities(selectedState || undefined);

  const passwordRules = useMemo(
    () => [
      {
        label: 'Entre 12 y 100 caracteres',
        ok: passwordValue.length >= 12 && passwordValue.length <= 100,
      },
      { label: 'Al menos una letra mayúscula (A–Z)', ok: /[A-Z]/.test(passwordValue) },
      { label: 'Al menos una letra minúscula (a–z)', ok: /[a-z]/.test(passwordValue) },
      { label: 'Al menos un número (0–9)', ok: /\d/.test(passwordValue) },
      {
        label: 'Al menos un carácter especial (@$!%*?&#._-)',
        ok: /[@$!%*?&#._-]/.test(passwordValue),
      },
    ],
    [passwordValue],
  );
  const passwordsMatch = confirmPasswordValue.length > 0 && passwordValue === confirmPasswordValue;

  const genderOptions = useMemo(
    () => (genders.data ?? []).map((g) => ({ value: g.id, label: g.name })),
    [genders.data],
  );
  const nationalityOptions = useMemo(
    () => (nationalities.data ?? []).map((n) => ({ value: n.id, label: n.name })),
    [nationalities.data],
  );
  const maritalOptions = useMemo(
    () => (marital.data ?? []).map((m) => ({ value: m.id, label: m.name })),
    [marital.data],
  );
  const stateOptions = useMemo(
    () => (states.data ?? []).map((s) => ({ value: s.code, label: s.name })),
    [states.data],
  );
  const birthStateOptions = useMemo(
    () => [...stateOptions, { value: 'NE', label: 'Nacido en el extranjero (NE)' }],
    [stateOptions],
  );
  const municipalityOptions = useMemo(
    () => (municipalities.data ?? []).map((m) => ({ value: m.id, label: m.name })),
    [municipalities.data],
  );
  const professionOptions = useMemo(
    () => (professions.data ?? []).map((p) => ({ value: p.id, label: p.name })),
    [professions.data],
  );
  const operationAmountOptions = useMemo(
    () => (operationAmounts.data ?? []).map((r) => ({ value: r.id, label: r.label })),
    [operationAmounts.data],
  );

  const selectedGenderName = useMemo(
    () => genders.data?.find((g) => g.id === watchedGenderId)?.name,
    [genders.data, watchedGenderId],
  );

  const identityCalcInput = useMemo(
    () => ({
      firstName: watchedName,
      secondName: watchedSecondName,
      lastName: watchedLastName,
      secondLastName: watchedSecondLastName,
      birthDate: watchedBirthDate,
      genderName: selectedGenderName,
      birthStateCode: watchedBirthStateCode,
    }),
    [
      watchedName,
      watchedSecondName,
      watchedLastName,
      watchedSecondLastName,
      watchedBirthDate,
      selectedGenderName,
      watchedBirthStateCode,
    ],
  );

  // Prefijos calculados bloqueados (no borrables): 16 caracteres de CURP y 10 caracteres de RFC
  const curpPrefix = useMemo(() => calculateCurp(identityCalcInput) ?? '', [identityCalcInput]);
  const rfcPrefix = useMemo(() => calculateRfc(identityCalcInput) ?? '', [identityCalcInput]);

  useEffect(() => {
    setValue('curp', curpPrefix ? `${curpPrefix}${curpSuffix}` : curpSuffix, {
      shouldValidate: curpSuffix.length > 0,
    });
  }, [curpPrefix, curpSuffix, setValue]);

  useEffect(() => {
    setValue('rfc', rfcPrefix ? `${rfcPrefix}${rfcSuffix}` : rfcSuffix, {
      shouldValidate: rfcSuffix.length > 0,
    });
  }, [rfcPrefix, rfcSuffix, setValue]);

  const currentStep = STEPS[step] ?? STEPS[0]!;

  const showErrorModal = (title: string, message: string) => {
    setSubmitModal({
      status: 'error',
      title,
      message,
      challenge: null,
    });
  };

  const handleNextStep = async () => {
    const valid = await trigger(currentStep.fields);
    if (valid) {
      setStep((s) => Math.min(STEPS.length - 1, s + 1));
      return;
    }
    const messages = currentStep.fields
      .map((field) => getFieldState(field).error?.message)
      .filter((msg): msg is string => Boolean(msg));
    const uniqueMessages = Array.from(new Set(messages));
    showErrorModal(
      'Revisa los datos de este paso',
      uniqueMessages.length > 0
        ? uniqueMessages.map((m) => `• ${m}`).join('\n')
        : 'Completa correctamente todos los campos obligatorios antes de continuar.',
    );
  };

  const handlePrevStep = () => {
    setStep((s) => Math.max(0, s - 1));
  };

  const onInvalidSubmit = (formErrors: Record<string, { message?: string } | undefined>) => {
    const messages = Object.values(formErrors)
      .map((err) => err?.message)
      .filter((msg): msg is string => Boolean(msg));
    const uniqueMessages = Array.from(new Set(messages));
    showErrorModal(
      'Revisa los datos del formulario',
      uniqueMessages.length > 0
        ? uniqueMessages.map((m) => `• ${m}`).join('\n')
        : 'Algunos campos tienen errores o faltan por completar.',
    );
  };

  const onSubmit = async (v: RegisterFormValues) => {
    setSubmitModal({
      status: 'loading',
      title: 'Creando tu cuenta bancaria...',
      message:
        'Estamos validando tus datos, generando tu cuenta digital y enviando tu código de verificación al correo.',
      challenge: null,
    });
    try {
      const selectedProf = professions.data?.find((p) => p.id === v.idProfession);
      const body: Record<string, string | number> = {
        name: v.name.trim(),
        lastName: v.lastName.trim(),
        birthDate: v.birthDate.trim(),
        curp: v.curp.trim().toUpperCase(),
        rfc: v.rfc.trim().toUpperCase(),
        idGender: v.idGender,
        idNationality: v.idNationality,
        idMaritalStatus: v.idMaritalStatus,
        email: v.email.trim(),
        mobilePhone: v.mobilePhone.trim(),
        street: v.street.trim(),
        exteriorNumber: v.exteriorNumber.trim(),
        neighborhood: v.neighborhood.trim(),
        idMunicipality: v.idMunicipality,
        claveEntidad: v.claveEntidad.trim(),
        postalCode: v.postalCode.trim(),
        idProfession: v.idProfession,
        occupation: selectedProf?.name ?? v.occupation.trim(),
        idOperationAmount: v.idOperationAmount,
        company: v.company.trim(),
        monthlyIncome: Number(v.monthlyIncome),
        initialBalance: 1000,
        password: v.password,
      };
      if (v.secondName.trim()) {
        body.secondName = v.secondName.trim();
      }
      if (v.secondLastName.trim()) {
        body.secondLastName = v.secondLastName.trim();
      }

      const { data } = await http.post<{ auth?: AuthResponseDto }>('/v1/clientes', body, {
        skipAuth: true,
      });
      let challenge = data?.auth ? toAuthChallenge(data.auth) : null;
      if (!challenge) {
        const outcome = await signInWithPasswordChallenge(v.email.trim(), v.password);
        if (outcome.kind === 'challenge') {
          challenge = outcome.challenge;
        }
      }

      if (challenge) {
        setSubmitModal({
          status: 'success',
          title: '¡Tu cuenta fue creada con éxito!',
          message: `Generamos tu cuenta bancaria digital y enviamos un código de 6 dígitos a ${challenge.email} para verificarla.`,
          challenge,
        });
      } else {
        setSubmitModal({ status: 'idle', title: '', message: '', challenge: null });
      }
    } catch (e) {
      const msg = toAppError(e).message;
      showErrorModal('No se pudo crear la cuenta', msg);
    }
  };

  const handleVerifyAccountCode = async () => {
    if (!verificationChallenge) return;
    setCodeTouched(true);
    if (!/^[0-9]{6}$/.test(verificationCode.trim())) {
      showErrorModal('Código incompleto', 'Introduce los 6 dígitos del código enviado a tu correo.');
      return;
    }
    setVerifyingCode(true);
    try {
      await verifyEmailOrLoginCode(
        verificationChallenge.challengeId,
        verificationChallenge.pollToken,
        verificationCode,
      );
    } catch (e) {
      showErrorModal('No se pudo verificar el código', toAppError(e).message);
    } finally {
      setVerifyingCode(false);
    }
  };

  const handleResendAccountCode = async () => {
    if (!verificationChallenge) return;
    setResendingCode(true);
    try {
      await send2faEmailCode(verificationChallenge.challengeId, verificationChallenge.pollToken);
      setVerificationNotice(`Reenviamos un nuevo código de 6 dígitos a ${verificationChallenge.email}.`);
    } catch (e) {
      showErrorModal('No se pudo reenviar el código', toAppError(e).message);
    } finally {
      setResendingCode(false);
    }
  };

  const handleOpenChangeEmail = () => {
    setNewEmail(verificationChallenge?.email ?? '');
    setNewEmailError(null);
    setChangeEmailOpen(true);
  };

  const handleConfirmChangeEmail = async () => {
    if (!verificationChallenge) return;
    const trimmed = newEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setNewEmailError('Ingresa un correo electrónico válido.');
      return;
    }
    setNewEmailError(null);
    setChangingEmail(true);
    try {
      const res = await changeVerificationEmail(
        verificationChallenge.challengeId,
        verificationChallenge.pollToken,
        trimmed,
      );
      const updatedEmail = res.email ?? trimmed;
      setVerificationChallenge((prev) => (prev ? { ...prev, email: updatedEmail } : prev));
      setValue('email', updatedEmail);
      setVerificationCode('');
      setCodeTouched(false);
      setChangeEmailOpen(false);
      setVerificationNotice(
        `Actualizamos tu correo a ${updatedEmail} y enviamos un nuevo código de 6 dígitos.`,
      );
    } catch (e) {
      setChangeEmailOpen(false);
      showErrorModal('No se pudo cambiar el correo', toAppError(e).message);
    } finally {
      setChangingEmail(false);
    }
  };

  if (verificationChallenge) {
    const codeError =
      codeTouched && verificationCode.length > 0 && verificationCode.length < 6
        ? 'El código debe tener exactamente 6 dígitos numéricos.'
        : undefined;
    return (
      <Screen>
        <Text style={styles.title}>Verifica tu cuenta</Text>
        <Text style={styles.stepCounter}>Cuenta creada · Verificación por correo</Text>

        <Card style={styles.card}>
          <Text style={styles.section}>Introduce tu código de verificación</Text>
          <Text style={styles.subtitle}>
            Para verificar tu cuenta creada ({verificationChallenge.email}), introduce el código de 6
            dígitos que se envió a tu correo electrónico.
          </Text>

          <Input
            label="Código de verificación (6 dígitos)"
            placeholder="000000"
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            maxLength={6}
            value={verificationCode}
            onBlur={() => setCodeTouched(true)}
            onChangeText={(txt) => {
              setVerificationCode(txt.replace(/[^0-9]/g, ''));
              setCodeTouched(true);
            }}
            error={codeError}
          />

          {verificationNotice ? <Text style={styles.matchText}>{verificationNotice}</Text> : null}

          <Button
            title="Verificar cuenta y entrar"
            loading={verifyingCode}
            onPress={() => void handleVerifyAccountCode()}
          />
          <Button
            title="Reenviar código"
            variant="outline"
            loading={resendingCode}
            onPress={() => void handleResendAccountCode()}
          />
          <Button
            title="¿Te equivocaste de correo? Cambiar correo"
            variant="ghost"
            onPress={handleOpenChangeEmail}
          />
        </Card>

        <Button
          title="Ir a iniciar sesión"
          variant="ghost"
          onPress={() => router.replace('/(auth)/login')}
        />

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
                onPress={() => void handleConfirmChangeEmail()}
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

        <AppModal
          visible={submitModal.status === 'error'}
          title={submitModal.title}
          message={submitModal.message}
          onRequestClose={() => setSubmitModal({ status: 'idle', title: '', message: '', challenge: null })}
          actions={
            <Button
              title="Entendido"
              onPress={() => setSubmitModal({ status: 'idle', title: '', message: '', challenge: null })}
            />
          }
        >
          <View style={styles.modalIconWrap}>
            <View style={[styles.modalIconCircle, { backgroundColor: colors.dangerBg }]}>
              <Ionicons name="alert-circle" size={44} color={colors.danger} />
            </View>
          </View>
        </AppModal>
      </Screen>
    );
  }

  const progressPct = ((step + 1) / STEPS.length) * 100;

  return (
    <Screen>
      <Text style={styles.title}>Apertura de cuenta</Text>
      <Text style={styles.stepCounter}>
        Paso {step + 1} de {STEPS.length} · {currentStep.title}
      </Text>

      <View style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
      </View>

      <Card style={styles.card}>
        <Text style={styles.section}>{currentStep.title}</Text>
        <Text style={styles.subtitle}>{currentStep.subtitle}</Text>

        {step === 0 ? (
          <>
            <Controller
              control={control}
              name="name"
              render={({ field }) => (
                <Input
                  label="Primer nombre"
                  placeholder="Ej. Alejandro"
                  autoCapitalize="words"
                  maxLength={62}
                  value={field.value}
                  onBlur={field.onBlur}
                  onChangeText={(txt) => field.onChange(sanitizeLettersOnly(txt))}
                  error={errors.name?.message}
                />
              )}
            />
            <Controller
              control={control}
              name="secondName"
              render={({ field }) => (
                <Input
                  label="Segundo nombre (opcional)"
                  placeholder="Ej. Guadalupe"
                  autoCapitalize="words"
                  maxLength={62}
                  value={field.value}
                  onBlur={field.onBlur}
                  onChangeText={(txt) => field.onChange(sanitizeLettersOnly(txt))}
                  error={errors.secondName?.message}
                />
              )}
            />
            <Controller
              control={control}
              name="lastName"
              render={({ field }) => (
                <Input
                  label="Apellido paterno"
                  placeholder="Ej. Hernández"
                  autoCapitalize="words"
                  maxLength={62}
                  value={field.value}
                  onBlur={field.onBlur}
                  onChangeText={(txt) => field.onChange(sanitizeLettersOnly(txt))}
                  error={errors.lastName?.message}
                />
              )}
            />
            <Controller
              control={control}
              name="secondLastName"
              render={({ field }) => (
                <Input
                  label="Apellido materno (opcional)"
                  placeholder="Ej. García"
                  autoCapitalize="words"
                  maxLength={62}
                  value={field.value}
                  onBlur={field.onBlur}
                  onChangeText={(txt) => field.onChange(sanitizeLettersOnly(txt))}
                  error={errors.secondLastName?.message}
                />
              )}
            />
            <Controller
              control={control}
              name="birthDate"
              render={({ field }) => (
                <BirthDatePickerField
                  label="Fecha de nacimiento"
                  value={field.value}
                  onChange={(iso) => {
                    field.onChange(iso);
                    clearErrors('birthDate');
                  }}
                  error={errors.birthDate?.message}
                />
              )}
            />
            <SelectField
              label="Género"
              placeholder="Selecciona tu género"
              value={watch('idGender') || null}
              options={genderOptions}
              loading={genders.isLoading}
              onSelect={(val) => {
                setValue('idGender', val, { shouldValidate: true, shouldTouch: true });
              }}
              error={errors.idGender?.message}
            />
            <SelectField
              label="Entidad de nacimiento (para calcular CURP)"
              placeholder="Selecciona el estado donde naciste"
              value={watchedBirthStateCode || null}
              options={birthStateOptions}
              loading={states.isLoading}
              searchable
              onSelect={(code) => {
                setValue('birthStateCode', code, { shouldValidate: true, shouldTouch: true });
              }}
              error={errors.birthStateCode?.message}
            />
            <SelectField
              label="Nacionalidad"
              placeholder="Selecciona tu nacionalidad"
              value={watch('idNationality') || null}
              options={nationalityOptions}
              loading={nationalities.isLoading}
              searchable
              onSelect={(val) => {
                setValue('idNationality', val, { shouldValidate: true, shouldTouch: true });
              }}
              error={errors.idNationality?.message}
            />
            <SelectField
              label="Estado civil"
              placeholder="Selecciona tu estado civil"
              value={watch('idMaritalStatus') || null}
              options={maritalOptions}
              loading={marital.isLoading}
              onSelect={(val) => {
                setValue('idMaritalStatus', val, { shouldValidate: true, shouldTouch: true });
              }}
              error={errors.idMaritalStatus?.message}
            />
          </>
        ) : null}

        {step === 1 ? (
          <>
            {curpPrefix || rfcPrefix ? (
              <View style={styles.autoCalcBox}>
                <Ionicons name="lock-closed-outline" size={18} color={colors.primary} />
                <Text style={styles.autoCalcText}>
                  Calculamos la base de tu CURP y RFC con tus datos del Paso 1. Solo escribe los
                  caracteres finales que faltan; si necesitas corregir la base, regresa al Paso 1.
                </Text>
              </View>
            ) : null}

            <Controller
              control={control}
              name="curp"
              render={({ field }) => (
                <Input
                  label="CURP (18 caracteres)"
                  lockedPrefix={curpPrefix || undefined}
                  placeholder={curpPrefix ? '01' : 'HERA950515HDFRND01'}
                  autoCapitalize="characters"
                  autoComplete="off"
                  importantForAutofill="no"
                  textContentType="none"
                  maxLength={curpPrefix ? 2 : 18}
                  value={curpPrefix ? curpSuffix : field.value}
                  onBlur={field.onBlur}
                  onChangeText={(txt) => {
                    const clean = sanitizeCurp(txt);
                    if (curpPrefix) {
                      const nextSuffix = clean.startsWith(curpPrefix)
                        ? clean.slice(curpPrefix.length, curpPrefix.length + 2)
                        : clean.slice(0, 2);
                      setCurpSuffix(nextSuffix);
                      field.onChange(`${curpPrefix}${nextSuffix}`);
                    } else {
                      setCurpSuffix(clean.slice(0, 18));
                      field.onChange(clean.slice(0, 18));
                    }
                  }}
                  error={errors.curp?.message}
                  hint={
                    curpPrefix
                      ? 'Solo completa los últimos 2 caracteres de tu CURP (homonimia y dígito verificador).'
                      : undefined
                  }
                />
              )}
            />
            <Controller
              control={control}
              name="rfc"
              render={({ field }) => (
                <Input
                  label="RFC (13 caracteres)"
                  lockedPrefix={rfcPrefix || undefined}
                  placeholder={rfcPrefix ? 'ABC' : 'HERA950515ABC'}
                  autoCapitalize="characters"
                  autoComplete="off"
                  importantForAutofill="no"
                  textContentType="none"
                  maxLength={rfcPrefix ? 3 : 13}
                  value={rfcPrefix ? rfcSuffix : field.value}
                  onBlur={field.onBlur}
                  onChangeText={(txt) => {
                    const clean = sanitizeRfc(txt);
                    if (rfcPrefix) {
                      const nextSuffix = clean.startsWith(rfcPrefix)
                        ? clean.slice(rfcPrefix.length, rfcPrefix.length + 3)
                        : clean.slice(0, 3);
                      setRfcSuffix(nextSuffix);
                      field.onChange(`${rfcPrefix}${nextSuffix}`);
                    } else {
                      setRfcSuffix(clean.slice(0, 13));
                      field.onChange(clean.slice(0, 13));
                    }
                  }}
                  error={errors.rfc?.message}
                  hint={
                    rfcPrefix ? 'Solo completa los últimos 3 caracteres de tu homoclave SAT.' : undefined
                  }
                />
              )}
            />
            <Controller
              control={control}
              name="email"
              render={({ field }) => (
                <Input
                  label="Correo electrónico"
                  keyboardType="email-address"
                  autoComplete="off"
                  importantForAutofill="no"
                  textContentType="none"
                  placeholder="correo@ejemplo.com"
                  maxLength={100}
                  value={field.value}
                  onBlur={field.onBlur}
                  onChangeText={field.onChange}
                  error={errors.email?.message}
                />
              )}
            />
            <Controller
              control={control}
              name="mobilePhone"
              render={({ field }) => (
                <Input
                  label="Teléfono celular (10 dígitos)"
                  keyboardType="number-pad"
                  placeholder="5512345678"
                  maxLength={10}
                  value={field.value}
                  onBlur={field.onBlur}
                  onChangeText={(txt) => field.onChange(txt.replace(/[^0-9]/g, ''))}
                  error={errors.mobilePhone?.message}
                />
              )}
            />
          </>
        ) : null}

        {step === 2 ? (
          <>
            <SelectField
              label="Entidad federativa (Estado)"
              placeholder="Selecciona tu estado"
              value={selectedState || null}
              options={stateOptions}
              loading={states.isLoading}
              searchable
              onSelect={(code) => {
                setValue('claveEntidad', code, { shouldValidate: true, shouldTouch: true });
                setValue('idMunicipality', 0, {
                  shouldValidate: false,
                  shouldDirty: false,
                  shouldTouch: false,
                });
                clearErrors('idMunicipality');
              }}
              error={errors.claveEntidad?.message}
            />
            <SelectField
              label="Municipio o Alcaldía"
              placeholder={
                selectedState ? 'Selecciona tu municipio' : 'Primero selecciona una entidad federativa'
              }
              value={watch('idMunicipality') || null}
              options={municipalityOptions}
              loading={Boolean(selectedState) && municipalities.isLoading}
              disabled={!selectedState}
              searchable
              emptyText="No se encontraron municipios para este estado"
              onSelect={(id) => {
                setValue('idMunicipality', id, { shouldValidate: true, shouldTouch: true });
              }}
              error={errors.idMunicipality?.message}
            />
            <Controller
              control={control}
              name="street"
              render={({ field }) => (
                <Input
                  label="Calle"
                  placeholder="Av. Reforma"
                  maxLength={100}
                  value={field.value}
                  onBlur={field.onBlur}
                  onChangeText={field.onChange}
                  error={errors.street?.message}
                />
              )}
            />
            <Controller
              control={control}
              name="exteriorNumber"
              render={({ field }) => (
                <Input
                  label="Número exterior"
                  placeholder="123"
                  maxLength={10}
                  value={field.value}
                  onBlur={field.onBlur}
                  onChangeText={field.onChange}
                  error={errors.exteriorNumber?.message}
                />
              )}
            />
            <Controller
              control={control}
              name="neighborhood"
              render={({ field }) => (
                <Input
                  label="Colonia"
                  placeholder="Juárez"
                  maxLength={80}
                  value={field.value}
                  onBlur={field.onBlur}
                  onChangeText={field.onChange}
                  error={errors.neighborhood?.message}
                />
              )}
            />
            <Controller
              control={control}
              name="postalCode"
              render={({ field }) => (
                <Input
                  label="Código postal (5 dígitos)"
                  keyboardType="number-pad"
                  placeholder="06600"
                  maxLength={5}
                  value={field.value}
                  onBlur={field.onBlur}
                  onChangeText={(txt) => field.onChange(txt.replace(/[^0-9]/g, ''))}
                  error={errors.postalCode?.message}
                />
              )}
            />
          </>
        ) : null}

        {step === 3 ? (
          <>
            <SelectField
              label="Profesión / Ocupación"
              placeholder="Selecciona tu profesión"
              value={watch('idProfession') || null}
              options={professionOptions}
              loading={professions.isLoading}
              searchable
              onSelect={(id) => {
                setValue('idProfession', id, { shouldValidate: true, shouldTouch: true });
                const found = professions.data?.find((p) => p.id === id);
                if (found) setValue('occupation', found.name, { shouldValidate: true });
              }}
              error={errors.idProfession?.message}
            />
            <Controller
              control={control}
              name="company"
              render={({ field }) => (
                <Input
                  label="Empresa o lugar de trabajo"
                  placeholder="Tecnología MX"
                  maxLength={100}
                  value={field.value}
                  onBlur={field.onBlur}
                  onChangeText={field.onChange}
                  error={errors.company?.message}
                />
              )}
            />
            <SelectField
              label="Monto de operación (rango mensual y límite por pago)"
              placeholder="Selecciona un rango de $5,000 en $5,000"
              value={watch('idOperationAmount') || null}
              options={operationAmountOptions}
              loading={operationAmounts.isLoading}
              onSelect={(id) => {
                setValue('idOperationAmount', id, { shouldValidate: true, shouldTouch: true });
              }}
              error={errors.idOperationAmount?.message}
            />
            <Text style={styles.helperNote}>
              Define tu perfil transaccional (CNBV) y el tope máximo permitido por operación en pagos.
              Podrás cambiarlo después en tu Perfil.
            </Text>
            <Controller
              control={control}
              name="monthlyIncome"
              render={({ field }) => (
                <Input
                  label="Ingreso mensual (MXN)"
                  keyboardType="decimal-pad"
                  placeholder="25000"
                  value={field.value}
                  onBlur={field.onBlur}
                  onChangeText={(txt) => field.onChange(sanitizeDecimalAmount(txt))}
                  error={errors.monthlyIncome?.message}
                />
              )}
            />
            <Controller
              control={control}
              name="password"
              render={({ field }) => (
                <Input
                  label="Contraseña"
                  placeholder="Mínimo 12 caracteres"
                  secureTextEntry
                  autoComplete="off"
                  importantForAutofill="no"
                  textContentType="none"
                  maxLength={100}
                  value={field.value}
                  onBlur={field.onBlur}
                  onChangeText={field.onChange}
                  error={errors.password?.message}
                />
              )}
            />
            <View style={styles.checklistBox}>
              <Text style={styles.checklistTitle}>Requisitos de seguridad</Text>
              {passwordRules.map((rule) => (
                <View key={rule.label} style={styles.checklistRow}>
                  <Ionicons
                    name={rule.ok ? 'checkmark-circle' : 'ellipse-outline'}
                    size={16}
                    color={rule.ok ? colors.success : colors.textMuted}
                  />
                  <Text style={[styles.checklistText, rule.ok && styles.checklistTextOk]}>
                    {rule.label}
                  </Text>
                </View>
              ))}
            </View>
            <Controller
              control={control}
              name="confirmPassword"
              render={({ field }) => (
                <Input
                  label="Confirmar contraseña"
                  placeholder="Vuelve a escribir tu contraseña"
                  secureTextEntry
                  autoComplete="off"
                  importantForAutofill="no"
                  textContentType="none"
                  maxLength={100}
                  value={field.value}
                  onBlur={field.onBlur}
                  onChangeText={field.onChange}
                  error={
                    errors.confirmPassword?.message ??
                    (confirmPasswordValue.length > 0 && !passwordsMatch
                      ? 'Las contraseñas no coinciden'
                      : undefined)
                  }
                />
              )}
            />
            {passwordsMatch ? (
              <View style={styles.matchRow}>
                <Ionicons name="checkmark-circle" size={16} color={colors.success} />
                <Text style={styles.matchText}>Las contraseñas coinciden</Text>
              </View>
            ) : null}
          </>
        ) : null}

        <View style={styles.navRow}>
          {step > 0 ? (
            <View style={styles.navBtnWrap}>
              <Button title="Anterior" variant="outline" onPress={handlePrevStep} />
            </View>
          ) : null}
          <View style={styles.navBtnWrap}>
            {step < STEPS.length - 1 ? (
              <Button title="Siguiente" onPress={() => void handleNextStep()} />
            ) : (
              <Button
                title="Crear cuenta bancaria"
                loading={isSubmitting}
                onPress={() => void handleSubmit(onSubmit, onInvalidSubmit)()}
              />
            )}
          </View>
        </View>
      </Card>

      <Button
        title="¿Ya tienes cuenta? Inicia sesión"
        variant="ghost"
        onPress={() => router.replace('/(auth)/login')}
      />

      <AppModal
        visible={submitModal.status !== 'idle'}
        title={submitModal.title}
        message={submitModal.message}
        onRequestClose={
          submitModal.status === 'error'
            ? () => setSubmitModal({ status: 'idle', title: '', message: '', challenge: null })
            : undefined
        }
        actions={
          submitModal.status === 'success' && submitModal.challenge ? (
            <Button
              title="Ingresar código de verificación"
              onPress={() => {
                const ch = submitModal.challenge!;
                setSubmitModal({ status: 'idle', title: '', message: '', challenge: null });
                setVerificationChallenge(ch);
                setVerificationCode('');
                setCodeTouched(false);
                setVerificationNotice(
                  `Enviamos un código de 6 dígitos a ${ch.email} para verificar tu cuenta creada.`,
                );
              }}
            />
          ) : submitModal.status === 'error' ? (
            <Button
              title="Entendido, revisar datos"
              onPress={() => setSubmitModal({ status: 'idle', title: '', message: '', challenge: null })}
            />
          ) : undefined
        }
      >
        {submitModal.status === 'loading' ? (
          <Loader message="Procesando solicitud..." />
        ) : submitModal.status === 'success' ? (
          <View style={styles.modalIconWrap}>
            <View style={[styles.modalIconCircle, { backgroundColor: colors.successBg }]}>
              <Ionicons name="checkmark-circle" size={44} color={colors.success} />
            </View>
          </View>
        ) : submitModal.status === 'error' ? (
          <View style={styles.modalIconWrap}>
            <View style={[styles.modalIconCircle, { backgroundColor: colors.dangerBg }]}>
              <Ionicons name="alert-circle" size={44} color={colors.danger} />
            </View>
          </View>
        ) : null}
      </AppModal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { ...typography.title, color: colors.text, marginBottom: spacing.xs },
  stepCounter: {
    ...typography.caption,
    color: colors.primary,
    fontWeight: '700',
    marginBottom: spacing.sm,
  },
  progressTrack: {
    height: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.border,
    overflow: 'hidden',
    marginBottom: spacing.md,
  },
  progressFill: {
    height: '100%',
    backgroundColor: colors.primary,
    borderRadius: radii.pill,
  },
  card: { gap: spacing.md, marginBottom: spacing.md },
  section: { ...typography.heading, color: colors.text },
  subtitle: { ...typography.caption, color: colors.textMuted, marginTop: -spacing.xs },
  helperNote: { ...typography.caption, color: colors.textMuted, marginTop: -spacing.xs },
  autoCalcBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.primarySoft,
    borderRadius: radii.md,
    padding: spacing.md,
  },
  autoCalcText: { ...typography.caption, color: colors.primary, flex: 1, lineHeight: 18 },
  serverError: { ...typography.caption, color: colors.danger },
  checklistBox: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  checklistTitle: {
    ...typography.caption,
    color: colors.text,
    fontWeight: '700',
    marginBottom: 2,
  },
  checklistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  checklistText: { ...typography.caption, color: colors.textMuted },
  checklistTextOk: { color: colors.success, fontWeight: '600' },
  matchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: -spacing.xs,
  },
  matchText: { ...typography.caption, color: colors.success, fontWeight: '600' },
  navRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  navBtnWrap: { flex: 1 },
  modalIconWrap: { alignItems: 'center', marginVertical: spacing.xs },
  modalIconCircle: {
    width: 68,
    height: 68,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
