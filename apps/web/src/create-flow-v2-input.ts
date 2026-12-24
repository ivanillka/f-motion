/** Live FileList clears when the input value is reset; copy files first. */
export function pickFilesFromFileInput(files: FileList | null): File[] {
  return Array.from(files ?? []);
}