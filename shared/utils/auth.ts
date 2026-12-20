export interface AdminUserCandidate {
  role?: string | null;
  banned?: boolean | null;
  banExpires?: Date | string | null;
}

export function isAdminUser(user?: AdminUserCandidate | null): boolean {
  if (!user) return false;
  if (user.banned && (!user.banExpires || new Date(user.banExpires).getTime() > Date.now())) {
    return false;
  }
  return Boolean(
    user.role
      ?.split(",")
      .map((role) => role.trim())
      .includes("admin"),
  );
}
