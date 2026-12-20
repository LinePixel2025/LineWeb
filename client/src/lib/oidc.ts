export const consentModes = {
  once: '首次确认',
  silent: '完全无感',
  always: '每次确认',
} as const

export const optionalFields = { picture: '头像', email: '邮箱', role: '角色', healthSync: '数字健康同步' } as const
export type ConsentMode = keyof typeof consentModes
export type OptionalField = keyof typeof optionalFields
const labels: Record<string, string> = { sub: '用户 ID', preferred_username: '用户名', offline_access: '离线访问', ...optionalFields }
export const identityLabel = (field: string) => labels[field] ?? field
