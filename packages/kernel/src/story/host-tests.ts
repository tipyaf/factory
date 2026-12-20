/** The folder of a component's host tests: tests that apply a sandbox themselves, which a person writes and the loop never runs. Pure. */
export function hostFolder(componentPath: string): string {
  return `${componentPath.replace(/\/+$/, "")}/test/integration/host`;
}

/** Whether `path` is inside the host folder of the component, compared segment by segment. Pure. */
export function isHostTest(path: string, componentPath: string): boolean {
  const folder = hostFolder(componentPath).split("/");
  const segments = path.split("/").filter((part) => part !== "" && part !== ".");
  return !segments.includes("..") && segments.length > folder.length && folder.every((part, index) => segments[index] === part);
}
