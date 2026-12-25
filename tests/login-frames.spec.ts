import { test, expect } from '@playwright/test'

// Production serves login assets outside the local API CSP. Mock Firebase here.
test.use({ bypassCSP: true })

test('登録・送信失敗・確認メール再送は独立フレームで、実際のFirebase応答を区別する', async ({
  page,
}) => {
  await page.route('**/api/session', (route) => route.fulfill({ status: 401, json: {} }))
  await page.route('**/auth/status', (route) =>
    route.fulfill({
      json: {
        enabled: true,
        github: true,
        signup: true,
        firebase: {
          apiKey: 'local-test-key',
          authDomain: 'localhost',
          projectId: 'plot-ui-test',
          appId: 'plot-ui-test',
        },
      },
    }),
  )
  const email = 'test@example.com'
  const token = [
    Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url'),
    Buffer.from(
      JSON.stringify({
        sub: 'local-test-user',
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
        firebase: { sign_in_provider: 'password' },
      }),
    ).toString('base64url'),
    'test',
  ].join('.')
  const auth = {
    localId: 'local-test-user',
    email,
    idToken: token,
    refreshToken: 'local-test-refresh',
    expiresIn: '3600',
    registered: true,
  }
  let attempts = 0,
    signups = 0,
    signins = 0
  await page.route('https://identitytoolkit.googleapis.com/**', async (route) => {
    const req = route.request()
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'POST, GET, OPTIONS',
    }
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const path = new URL(req.url()).pathname
    if (path.endsWith('accounts:signUp')) {
      signups++
      return route.fulfill({ headers, json: auth })
    }
    if (path.endsWith('accounts:signInWithPassword')) {
      signins++
      return route.fulfill({ headers, json: auth })
    }
    if (path.endsWith('accounts:lookup'))
      return route.fulfill({
        headers,
        json: {
          users: [
            {
              localId: auth.localId,
              email,
              emailVerified: false,
              providerUserInfo: [{ providerId: 'password', email, federatedId: email }],
            },
          ],
        },
      })
    if (path.endsWith('accounts:sendOobCode')) {
      attempts++
      expect(req.postDataJSON().requestType).toBe('VERIFY_EMAIL')
      expect(req.headers()['x-firebase-locale']).toBe('ja')
      return attempts === 1
        ? route.fulfill({
            status: 400,
            headers,
            json: { error: { code: 400, message: 'TOO_MANY_ATTEMPTS_TRY_LATER' } },
          })
        : route.fulfill({ headers, json: { email } })
    }
    return route.fulfill({ headers, json: {} })
  })
  await page.goto('/#login')
  await page.setViewportSize({ width: 320, height: 780 })
  await page.getByRole('button', { name: 'メールでログイン' }).click()
  await page.getByRole('button', { name: 'パスワードを忘れた場合' }).click()
  await expect(page.getByRole('heading', { name: 'パスワードを再設定' })).toBeVisible()
  await page.getByRole('button', { name: '戻る' }).click()
  await expect(page.getByRole('heading', { name: 'メールでログイン' })).toBeVisible()
  await page.getByRole('button', { name: '戻る' }).click()
  await page.getByRole('button', { name: '新規アカウント作成' }).click()
  await expect(page.getByRole('heading', { name: '新規登録' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'GitHub でログイン' })).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByLabel('メールアドレス').fill(email)
  await page.getByLabel('パスワード', { exact: true }).fill('Test-password-123')
  await page.getByRole('button', { name: 'アカウントを作成' }).click()
  await expect(page.getByRole('heading', { name: '確認メールを送信できませんでした。' })).toBeVisible({
    timeout: 15000,
  })
  await expect(page.getByLabel('パスワード', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '確認メールを再送' }).click()
  await expect(page.getByLabel('メールアドレス')).toHaveValue(email)
  await expect(page.getByLabel('パスワード', { exact: true })).toHaveValue('')
  await page.getByLabel('パスワード', { exact: true }).fill('Test-password-123')
  await page.getByRole('button', { name: '確認メールを再送' }).click()
  await expect(
    page.getByRole('heading', {
      name: '確認メールを送りました。メールアドレスを確認してからログインしてください。',
    }),
  ).toBeVisible()
  await expect(page.locator('.login-result > svg')).toBeVisible()
  await expect(page.getByLabel('メールアドレス')).toHaveCount(0)
  await expect(page.getByRole('status')).toHaveCount(0)
  expect(signups).toBe(1)
  expect(signins).toBe(1)
  expect(attempts).toBe(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await page.getByRole('button', { name: 'ログイン', exact: true }).click()
  await expect(page.getByLabel('メールアドレス')).toHaveValue(email)
  await expect(page.getByRole('button', { name: '確認メールを再送' })).toBeVisible()
  await page.goto('/#login-error')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'ログインを完了できませんでした。' })).toBeVisible()
  await page.getByRole('button', { name: 'ログイン', exact: true }).click()
  await expect(page.getByRole('button', { name: 'メールでログイン' })).toBeVisible()
})
