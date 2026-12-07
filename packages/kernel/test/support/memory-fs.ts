import type { SpecFs } from "../../src/spec/fs.ts";

/** An in-memory file system: keys are absolute POSIX paths of files; folders are implied. */
export function memoryFs(files: Readonly<Record<string, string>>): SpecFs {
  const paths = Object.keys(files);
  const isFolder = (path: string): boolean => paths.some((file) => file.startsWith(path + "/"));
  return {
    readText: (path) => Promise.resolve(files[path]),
    list: (dir) => {
      const names = new Set<string>();
      for (const file of paths) {
        if (file.startsWith(dir + "/")) names.add(file.slice(dir.length + 1).split("/")[0] ?? "");
      }
      return Promise.resolve([...names].reverse());
    },
    isDirectory: (path) => Promise.resolve(isFolder(path)),
  };
}
