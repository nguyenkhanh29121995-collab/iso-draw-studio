/** Cloud sync: shared types (accounts, roles, projects, shares, access) and the cloud store's state shape. */


export type StaffRole = 'admin' | 'auditor' | 'support';
export type UserRole = 'user' | StaffRole;
export interface CloudUser { id: string; email: string; name: string; guest?: boolean; verified?: boolean; admin?: boolean; manager?: boolean; twoFactor?: boolean;
  /** v1.22: admin (everything), auditor (reads the Admin panel), support (helps people) */
  staff?: StaffRole | null;
  /** an administrator set a temporary password: the person chooses their own before anything else */
  mustChangePassword?: boolean }
export type OAuthProvider = 'google' | 'facebook' | 'github';
/** v1.24: "manage" = edit + add / remove people and groups, links, page locks (not delete) */
export type Role = 'owner' | 'manage' | 'edit' | 'view';
export type Grant = 'view' | 'edit' | 'manage';
export const canManage = (role: Role | undefined) => role === 'owner' || role === 'manage';
export interface RemoteMeta { version: number; role: Role; roomLocked?: boolean; ownerId?: string; localUpdatedAt?: number; contentKey?: string }
export interface CloudProject { id: string; name: string; pages: number; version: number; updatedAt: number; ownerId: string; ownerName: string; role: Role; deletedAt: number | null;
  /** v1.24: how it reaches me — my own, a team project of one of my groups, shared with me */
  scope?: 'mine' | 'team' | 'shared'; groupId?: string | null; groupName?: string | null }
export interface VersionInfo { id: string; version: number; label: string | null; authorName: string | null; createdAt: number }
export interface ShareInfo { id: string; token: string; role: 'view' | 'edit'; expiresAt: number | null; createdAt: number; url: string }
export interface MemberInfo { userId: string; name: string; email: string; role: Grant }
/** v1.24: a page only some people may edit */
export interface PageLockInfo { pageId: string; userIds: string[]; groupIds: string[]; canEdit: boolean; editors: string[] }
/** what the Share dialog may offer this person (the server checks all of it again) */
export interface SharePolicy {
  people: boolean; groups: boolean; maxGrant: Grant; manage: boolean; links: boolean; editLinks: boolean; invites: boolean;
  pageLocks: boolean; team: boolean; scope: 'anyone' | 'groups'; teamCreators: 'members' | 'managers'; teamDefaultRole: 'view' | 'edit'; editorsAdd: boolean;
}
export interface AccessView {
  role: Role; roomLocked?: boolean; policy: SharePolicy;
  owner: { userId: string; name: string; email: string } | null;
  team: { groupId: string; name: string; role: 'view' | 'edit'; members: number; managers: string[] } | null;
  members: MemberInfo[];
  groups: { groupId: string; name: string; role: Grant; members: number }[];
  locks: PageLockInfo[]; lockedPages: string[];
}
export interface MyGroup { id: string; name: string; manager: boolean; canMakeTeam: boolean }

export type Status = 'checking' | 'offline' | 'signedOut' | 'signedIn';
export interface CloudState {
  status: Status;
  user?: CloudUser;
  /** A revoked session is not equivalent to an anonymous visitor. */
  blocked?: string;
  /** OAuth providers the server has credentials for */
  providers: OAuthProvider[];
  /** token from a /?reset=… link, waiting for the new password */
  resetToken?: string;
  /** first sign-in factor passed; waiting for the authenticator code */
  twoFactorTicket?: string;
  /** server has an AI key configured */
  ai?: boolean;
  sync: 'idle' | 'syncing' | 'synced' | 'error' | 'conflict' | 'local';
  lastError?: string;
  /** remote version/role per document id (persisted in localStorage) */
  remote: Record<string, RemoteMeta>;
  conflict?: { serverVersion: number };
  /** a shared edit link opened while signed out: re-opened after sign-in to join as editor */
  pendingShare?: string;
  /** v1.24: who has access to the open project, its page locks (for the tabs and the Share dialog) */
  access?: AccessView & { id: string };
  /** the page "Who can edit this page" is open for */
  lockTarget?: string;
}
