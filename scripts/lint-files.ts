const LINTED = /\.(?:[cm]?[jt]s|[jt]sx)$/;
/** A change of one of these can change the verdict on any file. */
const SETTINGS = /^(?:eslint\.config\.js|eslint-suppressions\.json|package\.json|pnpm-lock\.yaml|\.pnpmfile\.cjs|packages\/[^/]+\/(?:lint\.config\.js|package\.json)|(?:packages\/[^/]+\/)?tsconfig[^/]*\.json)$/;

/** What ESLint must look at for the changed files: everything, or a list that may be empty. Pure. */
export function lintTargets(changed: readonly string[]): "all" | readonly string[] {
  if (changed.some((path) => SETTINGS.test(path))) return "all";
  return changed.filter((path) => LINTED.test(path));
}
