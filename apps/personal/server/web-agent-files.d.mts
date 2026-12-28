export declare const agentFileAccept: string;
export declare function agentFileProblem(
  files: readonly ({ name: string; size: number } | { name: string; text: string })[],
  translate: typeof import("@agentstudio/i18n").t,
): string | undefined;
