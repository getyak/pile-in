// Preserve registry identities. "Gemini" is also the model family people search for.
export const antigravityId = "acp_antigravity-acp";
export const isGeminiCli = (id: string) => id === "gemini" || id === "acp_gemini";
export const googleAgentAliases = (id: string) => id === antigravityId ? "Antigravity agy 反重力 Gemini" : "";
