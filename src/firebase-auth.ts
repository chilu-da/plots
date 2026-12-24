import { getApps, initializeApp, type FirebaseOptions } from 'firebase/app'
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  inMemoryPersistence,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth'
import { problem } from './data'

function auth(config: FirebaseOptions) {
  const app = getApps().find((a) => a.name === 'plot') || initializeApp(config, 'plot')
  return getAuth(app)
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
export async function googleLogin(config: FirebaseOptions) {
  const client = auth(config)
  await setPersistence(client, inMemoryPersistence)
  const { user } = await signInWithPopup(client, new GoogleAuthProvider())
  try {
    await finish(user)
  } finally {
    await signOut(client)
  }
}
export async function emailLogin(
  config: FirebaseOptions,
  mode: 'login' | 'register' | 'reset',
  email: string,
  password: string,
) {
  const client = auth(config)
  await setPersistence(client, inMemoryPersistence)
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
      await sendEmailVerification(user)
      return '確認メールを送りました。メールアドレスを確認してからログインしてください。'
    }
    await finish(user)
  } finally {
    await signOut(client)
  }
}
