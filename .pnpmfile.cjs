function readPackage(pkg) {
  const lintOnly =
    pkg.name === "typescript-eslint" ||
    pkg.name === "ts-api-utils" ||
    pkg.name?.startsWith("@typescript-eslint/");
  if (lintOnly && pkg.peerDependencies?.typescript !== undefined) {
    delete pkg.peerDependencies.typescript;
    pkg.dependencies = { ...pkg.dependencies, typescript: "npm:typescript@6.0.3" };
  }
  return pkg;
}

module.exports = { hooks: { readPackage } };
