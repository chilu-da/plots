import { getApps, initializeApp, type FirebaseOptions } from 'firebase/app'
import {
  createUserWithEmailAndPassword,
  browserPopupRedirectResolver,
  getAuth,
  GoogleAuthProvider,
  initializeAuth,
  inMemoryPersistence,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth'
import { problem } from './data'

function auth(config: FirebaseOptions) {
  const existing = getApps().find((app) => app.name === 'plot')
  if (existing) return getAuth(existing)
  return initializeAuth(initializeApp(config, 'plot'), {
    persistence: inMemoryPersistence,
    popupRedirectResolver: browserPopupRedirectResolver,
  })
}
async function finish(user: User) {
  const response = await fetch('/auth/firebase/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: await user.getIdToken() }),
    redirect: 'error',
  })
  if (!response.ok) problem('本人確認済みのアカウントでログインしてください。')
  location.replace('/')
}
export async function prepareGoogleLogin(config: FirebaseOptions) {
  const client = auth(config)
  await client.authStateReady()
  return async () => {
    const { user } = await signInWithPopup(client, new GoogleAuthProvider())
    try {
      await finish(user)
    } finally {
      await signOut(client)
    }
  }
}
export async function emailLogin(
  config: FirebaseOptions,
  mode: 'login' | 'register' | 'reset' | 'resend',
  email: string,
  password: string,
) {
  const client = auth(config)
  client.languageCode = 'ja'
  await client.authStateReady()
  if (mode === 'reset') {
    await sendPasswordResetEmail(client, email).catch((e) => {
      if (e?.code !== 'auth/user-not-found') throw e
    })
    return '登録済みの場合は、再設定のメールが届きます。'
  }
  const { user } =
    mode === 'register'
      ? await createUserWithEmailAndPassword(client, email, password)
      : await signInWithEmailAndPassword(client, email, password)
  try {
    if (!user.emailVerified) {
      try {
        await sendEmailVerification(user)
        return 'verification-sent' as const
      } catch {
        // Creation may already have succeeded. Never report a successful send
        // when Firebase rejected it; allow authentication-based retry.
        return 'verification-failed' as const
      }
    }
    await finish(user)
  } finally {
    await signOut(client)
  }
}
