import {cachedSessionSummary} from '../auth.js'
import {listProfiles} from '../profiles.js'

/** One profile as `profile list` and `home` show it; the client ID is masked as in the table view. */
export interface ProfileSummary {
  readonly name: string
  readonly isDefault: boolean
  readonly clientId: string
  /** `cached` when a sign-in is stored for this profile's client ID; it may still have expired. */
  readonly session: 'cached' | 'none'
  /** Organisation name cached at sign-in; confirm it live with `org details` before any call. */
  readonly organisation: string | null
}

export function maskClientId(clientId: string): string {
  return `${clientId.slice(0, 8)}...`
}

export function profileSummaries(): {profiles: ProfileSummary[]; defaultProfile?: string} {
  const {profiles, defaultProfile} = listProfiles()
  return {
    defaultProfile,
    profiles: profiles.map(profile => {
      const session = cachedSessionSummary(profile.name, profile.clientId)
      return {
        name: profile.name,
        isDefault: profile.name === defaultProfile,
        clientId: maskClientId(profile.clientId),
        session: session.cached ? 'cached' : 'none',
        organisation: session.tenantName ?? null,
      }
    }),
  }
}
