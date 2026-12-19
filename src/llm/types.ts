// Format pesan OpenAI Chat Completions, yang dipakai OpenRouter untuk semua model.

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface AssistantMessage {
  role: "assistant";
  content: string | null;
  tool_calls?: ToolCall[];
  /** Field tambahan dari model (mis. reasoning_details) ikut dikirim balik apa adanya. */
  [extra: string]: unknown;
}

export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | AssistantMessage
  | { role: "tool"; tool_call_id: string; content: string };

export interface ToolSpec {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface ChatRequest {
  /** Urutan model: yang pertama dicoba dulu, sisanya cadangan. */
  chain: string[];
  messages: ChatMessage[];
  tools?: ToolSpec[];
  maxTokens?: number;
}

export interface ChatResult {
  message: AssistantMessage;
  /** Model yang benar-benar menjawab (bisa model cadangan). */
  model: string;
  finishReason?: string;
  usage?: unknown;
}

export interface LlmClient {
  chat(req: ChatRequest): Promise<ChatResult>;
}
