/** The only way spec checks reach the disk, so that they can run on an in-memory file system in tests. */
export interface SpecFs {
  /** The file's text, or undefined when it cannot be read. */
  readText(path: string): Promise<string | undefined>;
  /** Names of the entries of a folder, in any order; empty when the folder cannot be read. */
  list(dir: string): Promise<readonly string[]>;
  isDirectory(path: string): Promise<boolean>;
  /** Whether the path is a symbolic link; absent on a file system that has none. */
  isLink?(path: string): Promise<boolean>;
}
