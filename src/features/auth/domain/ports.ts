import type {
  AuthChallengeStatusDto,
  PendingLogin2faDto,
  TotpSetupResponseDto,
  TotpStatusResponseDto,
} from '../data/dto';
import type { AuthResult, BiometricType, LoginOutcome } from './entities';

/** Puerto de acceso al backend de autenticación. */
export interface AuthRepository {
  login(email: string, password: string): Promise<AuthResult>;
  loginChannel?(email: string, password: string, channel: 'WEB' | 'MOBILE'): Promise<LoginOutcome>;
  verifyChallengeCode?(challengeId: string, pollToken: string, code: string): Promise<AuthResult>;
  sendChallengeCode?(challengeId: string, pollToken: string): Promise<AuthChallengeStatusDto>;
  changeVerificationEmail?(
    challengeId: string,
    pollToken: string,
    nuevoEmail: string,
  ): Promise<AuthChallengeStatusDto>;
  requestChallengeBiometric?(challengeId: string, pollToken: string): Promise<AuthChallengeStatusDto>;
  getChallengeStatus?(challengeId: string, pollToken: string): Promise<AuthChallengeStatusDto>;
  cancelChallenge?(challengeId: string, pollToken: string): Promise<AuthChallengeStatusDto>;
  getPendingLogin2fa?(): Promise<PendingLogin2faDto[]>;
  approveLogin2fa?(challengeId: string, confirmationToken: string): Promise<PendingLogin2faDto>;
  rejectLogin2fa?(challengeId: string): Promise<PendingLogin2faDto>;
  setupTotp?(): Promise<TotpSetupResponseDto>;
  activateTotp?(code: string): Promise<TotpStatusResponseDto>;
  deactivateTotp?(): Promise<TotpStatusResponseDto>;
  getTotpStatus?(): Promise<TotpStatusResponseDto>;
  loginBiometric(email: string, biometricType: BiometricType, secret: string): Promise<AuthResult>;
  enrollBiometric(idClient: number, biometricType: BiometricType, secret: string): Promise<void>;
  refresh(refreshToken: string): Promise<AuthResult>;
  /** Confirma una operación sensible (ej. pago) con contraseña o huella y devuelve un token de un solo uso. */
  confirmOperation(params: {
    password?: string;
    biometricType?: BiometricType;
    biometricData?: string;
  }): Promise<string>;
  /** Revoca el refresh token del usuario del JWT actual. */
  logout(): Promise<void>;
}

/** Puerto del sensor biométrico del dispositivo. */
export interface BiometricGateway {
  isAvailable(): Promise<boolean>;
  /** Devuelve true si el usuario se autenticó; lanza AppError si no hay hardware/enrolamiento. */
  authenticate(promptMessage: string): Promise<boolean>;
  generateSecret(): Promise<string>;
}

/** Puerto de almacenamiento seguro de secretos y preferencias de sesión. */
export interface SecretStore {
  getBiometricSecret(email: string): Promise<string | null>;
  saveBiometricSecret(email: string, secret: string): Promise<void>;
  removeBiometricSecret(email: string): Promise<void>;
  getRefreshToken(): Promise<string | null>;
  saveRefreshToken(token: string): Promise<void>;
  clearRefreshToken(): Promise<void>;
  getLastEmail(): Promise<string | null>;
  saveLastEmail(email: string): Promise<void>;
}
