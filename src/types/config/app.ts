/**
 * 应用配置相关类型定义
 */

// 连接配置接口
export interface ConnectionConfig {
  heartbeatInterval?: number;
  heartbeatTimeout?: number;
  reconnectInterval?: number;
  maxReconnectAttempts?: number;
  connectionTimeout?: number;
  autoReconnect?: boolean;
}

/**
 * 本地 MCP 服务器配置
 */
export interface LocalMCPServerConfig {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

/**
 * SSE MCP 服务器配置
 */
export interface SSEMCPServerConfig {
  type: "sse";
  url: string;
  /** 请求头 */
  headers?: Record<string, string>;
}

/**
 * HTTP MCP 服务器配置
 * 支持 type: "http" 和 type: "streamable-http" 两种模式
 */
export interface HTTPMCPServerConfig {
  type?: "http" | "streamable-http"; // 可选，默认就是 http
  url: string;
  /** 请求头 */
  headers?: Record<string, string>;
}

/** @deprecated 使用 HTTPMCPServerConfig 代替 */
export type StreamableHTTPMCPServerConfig = HTTPMCPServerConfig;

/**
 * MCP 服务器配置联合类型
 */
export type MCPServerConfig =
  | LocalMCPServerConfig
  | SSEMCPServerConfig
  | HTTPMCPServerConfig;

/**
 * MCP 工具配置
 */
export interface MCPToolConfig {
  description?: string;
  enable: boolean;
  usageCount?: number;
  lastUsedTime?: string;
}

/**
 * MCP 服务器工具配置
 */
export interface MCPServerToolsConfig {
  tools: Record<string, MCPToolConfig>;
}

/**
 * 应用主配置接口
 */
export interface AppConfig {
  mcpEndpoint: string | string[];
  mcpServers: Record<string, MCPServerConfig>;
  mcpServerConfig?: Record<string, MCPServerToolsConfig>;
  /**
   * 接入点与 MCP 服务的绑定关系
   *
   * key 为接入点 URL，value 为该接入点允许使用的 MCP 服务名列表。
   * 未在此配置中的接入点将使用所有已配置的 MCP 服务（向后兼容）。
   * 空数组表示该接入点不使用任何 MCP 服务。
   *
   * @example
   * ```json
   * {
   *   "endpointMcpBindings": {
   *     "wss://api.xiaozhi.me/mcp/?token=abc": ["calculator", "datetime"],
   *     "wss://api.xiaozhi.me/mcp/?token=xyz": ["search"]
   *   }
   * }
   * ```
   */
  endpointMcpBindings?: Record<string, string[]>;
  /**
   * 接入点名称映射
   *
   * key 为接入点 URL，value 为用户自定义的接入点名称（用于在 UI 中显示）。
   * 未在此配置中的接入点将显示截断后的 URL。
   *
   * @example
   * ```json
   * {
   *   "endpointNames": {
   *     "wss://api.xiaozhi.me/mcp/?token=abc": "客厅音箱",
   *     "wss://api.xiaozhi.me/mcp/?token=xyz": "卧室音箱"
   *   }
   * }
   * ```
   */
  endpointNames?: Record<string, string>;
  connection?: ConnectionConfig;
  modelscope?: ModelScopeConfig;
  webUI?: WebUIConfig;
  platforms?: PlatformsConfig;
  /** ASR（语音识别）配置 */
  asr?: ASRConfig;
  /** TTS（语音合成）配置 */
  tts?: TTSConfig;
  /** LLM（大语言模型）配置 */
  llm?: LLMConfig;
  /** 工具调用日志配置 */
  toolCallLog?: ToolCallLogConfig;
}

/**
 * ModelScope 配置
 */
export interface ModelScopeConfig {
  apiKey?: string;
}

/**
 * Web UI 配置
 */
export interface WebUIConfig {
  port?: number;
  autoRestart?: boolean;
}

/**
 * 平台配置
 */
export interface PlatformsConfig {
  [platformName: string]: PlatformConfig;
}

/**
 * 平台配置接口
 */
export interface PlatformConfig {
  token?: string;
}

/**
 * ASR（语音识别）配置接口
 */
export interface ASRConfig {
  /** 应用 ID */
  appid?: string;
  /** 访问令牌 */
  accessToken?: string;
  /** 集群类型 */
  cluster?: string;
  /** WebSocket 端点 */
  wsUrl?: string;
  /** VAD 端点检测窗口大小(ms)，启用服务端 VAD 判停
   *  设为 0 或不传则禁用服务端 VAD，回退到客户端静音超时
   *  推荐值: 800，最小值: 200 */
  vadEndWindowSize?: number;
}

/**
 * TTS（语音合成）配置接口
 */
export interface TTSConfig {
  /** 应用 ID */
  appid?: string;
  /** 访问令牌 */
  accessToken?: string;
  /** 声音类型 */
  voice_type?: string;
  /** 编码格式 */
  encoding?: string;
  /** 集群类型 */
  cluster?: string;
  /** WebSocket 端点 */
  endpoint?: string;
}

/**
 * LLM（大语言模型）配置接口
 */
export interface LLMConfig {
  /** 模型名称 */
  model: string;
  /** API 密钥 */
  apiKey: string;
  /** API 基础地址 */
  baseURL: string;
  /** 自定义系统提示词 */
  prompt?: string;
}

/**
 * 工具调用日志配置接口
 */
export interface ToolCallLogConfig {
  /** 最大记录条数，默认 100 */
  maxRecords?: number;
  /** 自定义日志文件路径（可选） */
  logFilePath?: string;
}

/**
 * 扣子平台配置接口
 * 扩展自 PlatformConfig，要求 token 必填
 */
export interface CozePlatformConfig extends PlatformConfig {
  /** 扣子 API Token（必填） */
  token: string;
}
