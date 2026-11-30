/**
 * Where the team Office image is published (D2): `.github/workflows/office-image.yml` pushes one arm64 image per main
 * commit, tagged with the full 40-character commit, and never pushes a tag twice.
 */
export const OFFICE_IMAGE_REPOSITORY = "ghcr.io/syjkim0125/pazmo-office";

/** The image reference for `commit` (40 lowercase hex characters); anything else is refused. */
export function officeImage(commit: string): string {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error("OFFICE_IMAGE_COMMIT");
  return `${OFFICE_IMAGE_REPOSITORY}:${commit}`;
}
