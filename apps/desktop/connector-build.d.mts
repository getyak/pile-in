export function connectorProfile(value?: string): "core" | "compatibility";
export function connectorModules(ids: string[], profile: string): string[];
export function verifyConnectorBuild(out: string, expected: string): void;
