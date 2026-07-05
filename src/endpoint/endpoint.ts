/**
 * Endpoint 类
 * 管理单个小智接入点的 WebSocket 连接
 * 实现 MCP (Model Context Protocol) 协议通信
 *
 * 使用方式：
 * ```typescript
 * const mcpManager = new SharedMCPAdapter(globalMCPManager);
 * const endpoint = new Endpoint("ws://...", mcpManager);
 * await endpoint.connect();
 * ```
 */

import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import WebSocket from "ws";
import type { ExtendedMCPMessage, MCPMessage } from "./mcp.js";
import type {
  EndpointConnectionStatus,
  IMCPServiceManager,
  ToolCallResult,
} from "./types.js";
import {
  ConnectionState,
  ToolCallError as ToolCallErrorClass,
  ToolCallErrorCode as ToolCallErrorCodeEnum,
  ensureToolJSONSchema as ensureToolJSONSchemaFn,
} from "./types.js";
import { validateToolCallParams } from "./utils.js";
import { sliceEndpoint } from "./utils.js";

// 导出错误类型供外部使用
export {
  ToolCallErrorCodeEnum as ToolCallErrorCode,
  ToolCallErrorClass as ToolCallError,
};

/**
 * Endpoint 心跳与重连选项
 */
export interface EndpointOptions {
  /** 心跳间隔（毫秒），默认 30000。设为 0 表示禁用心跳保活 */
  heartbeatInterval?: number;
  /** 心跳响应（pong）超时时间（毫秒），默认 10000。超时未收到 pong 则判定连接已断开 */
  heartbeatTimeout?: number;
  /** 是否启用自动重连，默认 true */
  autoReconnect?: boolean;
  /** 最大重连次数，默认 10。设为 0 表示不限制次数 */
  maxReconnectAttempts?: number;
}

/**
 * Endpoint.create() 工厂方法配置接口
 */
export interface EndpointCreateConfig {
  /** 小智接入点 URL */
  endpointUrl: string;
  /** MCP 服务器配置（声明式） */
  mcpServers: Record<string, import("./types.js").MCPServerConfig>;
  /** 可选：重连延迟（毫秒），默认 2000 */
  reconnectDelay?: number;
  /** 可选：心跳与重连选项 */
  options?: EndpointOptions;
}

/**
 * Endpoint 类
 * 负责管理单个小智接入点的 WebSocket 连接
 *
 * 使用方式 1：直接使用构造函数（需要先创建 MCPManager）
 * ```typescript
 * const mcpManager = new MCPManager();
 * mcpManager.addServer("calculator", { command: "npx", args: ["-y", "@xiaozhi-client/calculator-mcp"] });
 * await mcpManager.connect();
 * const mcpAdapter = new SharedMCPAdapter(mcpManager);
 * const endpoint = new Endpoint("ws://...", mcpAdapter, 2000);
 * ```
 *
 * 使用方式 2：使用工厂方法（推荐，更简洁）
 * ```typescript
 * const endpoint = await Endpoint.create({
 *   endpointUrl: "ws://...",
 *   mcpServers: {
 *     calculator: { command: "npx", args: ["-y", "@xiaozhi-client/calculator-mcp"] }
 *   },
 *   reconnectDelay: 2000,
 * });
 * ```
 */
export class Endpoint {
  private endpointUrl: string;
  private ws: WebSocket | null = null;
  private connectionStatus = false;
  private serverInitialized = false;
  private mcpAdapter: IMCPServiceManager;

  // 连接状态管理
  private connectionState: ConnectionState = ConnectionState.DISCONNECTED;

  // 最后一次错误信息
  private lastError: string | null = null;

  // 连接超时定时器
  private connectionTimeout: NodeJS.Timeout | null = null;

  // 工具调用超时配置
  private toolCallTimeout = 30000;
  private reconnectDelay: number; // 重连延迟（毫秒）

  // 心跳保活相关
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private pongTimeoutTimer: NodeJS.Timeout | null = null;
  private heartbeatInterval: number; // 心跳间隔（毫秒），0 表示禁用
  private heartbeatTimeout: number; // pong 超时时间（毫秒）

  // 自动重连相关
  private autoReconnect: boolean;
  private maxReconnectAttempts: number; // 0 表示不限制
  private reconnectAttempts = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  // 标记是否为主动断开，避免主动断开时触发自动重连
  private manualDisconnect = false;

  /**
   * 构造函数
   *
   * @param endpointUrl - 小智接入点 URL
   * @param mcpManager - MCP 服务管理器（依赖注入）
   * @param reconnectDelay - 可选的重连延迟（毫秒）
   * @param options - 可选的心跳与重连选项
   */
  constructor(
    endpointUrl: string,
    mcpManager: IMCPServiceManager,
    reconnectDelay?: number,
    options?: EndpointOptions
  ) {
    this.endpointUrl = endpointUrl;
    this.reconnectDelay = reconnectDelay ?? 2000;

    // 使用注入的 MCP 管理器
    this.mcpAdapter = mcpManager;

    // 心跳保活配置
    this.heartbeatInterval = options?.heartbeatInterval ?? 30000;
    this.heartbeatTimeout = options?.heartbeatTimeout ?? 10000;

    // 自动重连配置
    this.autoReconnect = options?.autoReconnect ?? true;
    this.maxReconnectAttempts = options?.maxReconnectAttempts ?? 10;
  }

  /**
   * 工厂方法：使用声明式配置创建 Endpoint 实例
   *
   * 这是一个便捷方法，用于简化 Endpoint 的创建流程。
   * 内部会自动创建并配置 MCPManager，然后创建 Endpoint 实例。
   *
   * @param config - 配置对象
   * @returns Promise<Endpoint> - 已创建的 Endpoint 实例
   *
   * @example
   * ```typescript
   * const endpoint = await Endpoint.create({
   *   endpointUrl: "wss://api.xiaozhi.me/mcp/?token=...",
   *   mcpServers: {
   *     calculator: {
   *       command: "npx",
   *       args: ["-y", "@xiaozhi-client/calculator-mcp"]
   *     }
   *   },
   *   reconnectDelay: 2000
   * });
   * ```
   */
  static async create(config: EndpointCreateConfig): Promise<Endpoint> {
    // 动态导入相关模块
    const { InternalMCPManagerAdapter } = await import(
      "./internal-mcp-manager.js"
    );

    // 创建内部 MCP 管理器适配器配置
    const endpointConfig = {
      mcpServers: config.mcpServers,
      reconnectDelay: config.reconnectDelay,
    };

    // 使用 InternalMCPManagerAdapter 创建 MCP 管理器
    const internalMCPManager = new InternalMCPManagerAdapter(endpointConfig);

    try {
      // 初始化 MCP 管理器（这会连接所有 MCP 服务）
      await internalMCPManager.initialize();
    } catch (error) {
      // 清理已启动的资源
      await internalMCPManager.cleanup();
      throw error;
    }

    // 创建并返回 Endpoint 实例
    return new Endpoint(
      config.endpointUrl,
      internalMCPManager,
      config.reconnectDelay,
      config.options
    );
  }

  /**
   * 获取 Endpoint URL
   */
  getUrl(): string {
    return this.endpointUrl;
  }

  /**
   * 获取当前所有工具列表
   */
  getTools(): Tool[] {
    try {
      const allTools = this.mcpAdapter.getAllTools();

      return allTools.map((toolInfo) => ({
        name: toolInfo.name,
        description: toolInfo.description,
        inputSchema: ensureToolJSONSchemaFn(toolInfo.inputSchema),
      }));
    } catch (error) {
      console.error(
        `获取工具列表失败: ${error instanceof Error ? error.message : String(error)}`
      );
      return [];
    }
  }

  /**
   * 连接小智接入点
   */
  public async connect(): Promise<void> {
    // 初始化 MCP 适配器
    await this.mcpAdapter.initialize();

    // 如果正在连接中，等待当前连接完成
    if (this.connectionState === ConnectionState.CONNECTING) {
      throw new Error("连接正在进行中，请等待连接完成");
    }

    // 手动调用 connect 视为主动连接，重置重连计数和主动断开标志
    this.manualDisconnect = false;
    this.reconnectAttempts = 0;
    // 取消可能挂起的自动重连
    this.cancelReconnect();

    // 清理之前的连接
    this.cleanupConnection();

    return this.attemptConnection();
  }

  /**
   * 尝试建立连接
   */
  private async attemptConnection(): Promise<void> {
    this.connectionState = ConnectionState.CONNECTING;
    console.debug(`正在连接小智接入点: ${sliceEndpoint(this.endpointUrl)}`);

    return new Promise((resolve, reject) => {
      // 设置连接超时
      this.connectionTimeout = setTimeout(() => {
        const error = new Error("连接超时 (10000ms)");
        this.handleConnectionError(error);
        reject(error);
      }, 10000);

      this.ws = new WebSocket(this.endpointUrl);

      this.ws!.on("open", () => {
        this.handleConnectionSuccess();
        resolve();
      });

      this.ws!.on("message", (data) => {
        try {
          const message: MCPMessage = JSON.parse(data.toString());
          this.handleMessage(message);
        } catch (error) {
          console.error("MCP 消息解析错误:", error);
        }
      });

      // 收到服务端的 pong 响应，重置 pong 超时定时器
      this.ws!.on("pong", () => {
        this.handlePong();
      });

      this.ws!.on("close", (code, reason) => {
        this.handleConnectionClose(code, reason.toString());
      });

      this.ws!.on("error", (error) => {
        this.handleConnectionError(error);
        reject(error);
      });
    });
  }

  /**
   * 处理连接成功
   */
  private handleConnectionSuccess(): void {
    // 清理连接超时定时器
    if (this.connectionTimeout) {
      clearTimeout(this.connectionTimeout);
      this.connectionTimeout = null;
    }

    this.connectionStatus = true;
    this.connectionState = ConnectionState.CONNECTED;
    // 连接成功后重置重连计数
    this.reconnectAttempts = 0;

    console.debug("MCP WebSocket 连接已建立");

    // 启动心跳保活
    this.startHeartbeat();
  }

  /**
   * 处理连接错误
   */
  private handleConnectionError(error: Error): void {
    // 记录最后一次错误信息
    this.lastError = error.message;

    // 清理连接超时定时器
    if (this.connectionTimeout) {
      clearTimeout(this.connectionTimeout);
      this.connectionTimeout = null;
    }

    console.error("MCP WebSocket 错误:", error.message);

    // 清理当前连接
    this.cleanupConnection();
  }

  /**
   * 处理连接关闭
   *
   * @param code - 关闭码
   * @param reason - 关闭原因
   */
  private handleConnectionClose(code: number, reason: string): void {
    this.connectionStatus = false;
    this.serverInitialized = false;
    this.connectionState = ConnectionState.DISCONNECTED;

    // 停止心跳
    this.stopHeartbeat();

    console.info(`小智连接已关闭 (代码: ${code}, 原因: ${reason})`);

    // 非主动断开时尝试自动重连
    if (!this.manualDisconnect) {
      this.scheduleReconnect();
    }
  }

  /**
   * 清理连接资源
   */
  private cleanupConnection(): void {
    // 停止心跳和 pong 超时
    this.stopHeartbeat();

    // 清理 WebSocket
    if (this.ws) {
      this.ws.removeAllListeners();

      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.close(1000, "Cleaning up connection");
        } else if (this.ws.readyState === WebSocket.CONNECTING) {
          this.ws.terminate();
        }
      } catch (error) {
        console.debug("WebSocket 关闭时出现错误（已忽略）:", error);
      }

      this.ws = null;
    }

    // 清理连接超时定时器
    if (this.connectionTimeout) {
      clearTimeout(this.connectionTimeout);
      this.connectionTimeout = null;
    }

    // 重置连接状态
    this.connectionStatus = false;
    this.serverInitialized = false;

    // 重置连接状态为已断开
    this.connectionState = ConnectionState.DISCONNECTED;
  }

  /**
   * 处理 MCP 消息
   */
  private handleMessage(message: MCPMessage): void {
    // console.debug("收到 MCP 消息:", JSON.stringify(message, null, 2));

    if (!message.method) {
      console.debug("收到没有 method 字段的消息，忽略");
      return;
    }

    switch (message.method) {
      case "initialize":
      case "notifications/initialized":
        this.sendResponse(message.id, {
          protocolVersion: "2024-11-05",
          capabilities: {
            tools: { listChanged: true },
            logging: {},
          },
          serverInfo: {
            name: "xiaozhi-mcp-server",
            version: "1.0.0",
          },
        });
        this.serverInitialized = true;
        console.debug("MCP 服务器初始化完成");
        break;

      case "tools/list": {
        const toolsList = this.getTools();
        this.sendResponse(message.id, { tools: toolsList });
        console.debug(`MCP 工具列表已发送 (${toolsList.length}个工具)`);
        break;
      }

      case "tools/call": {
        this.handleToolCall(message).catch((error) => {
          console.error("处理工具调用时发生未捕获错误:", error);
        });
        break;
      }

      case "ping":
        this.sendResponse(message.id, {});
        // console.debug("回应 MCP ping 消息");
        break;

      default:
        console.warn(`未知的 MCP 请求: ${message.method}`);
    }
  }

  /**
   * 发送响应消息
   */
  private sendResponse(id: number | string, result: unknown): void {
    // console.debug(
    //   `尝试发送响应: id=${id}, isConnected=${this.connectionStatus}, wsReadyState=${this.ws?.readyState}`
    // );

    if (this.connectionStatus && this.ws?.readyState === WebSocket.OPEN) {
      const response: ExtendedMCPMessage = {
        jsonrpc: "2.0",
        id,
        result,
      };

      try {
        this.ws.send(JSON.stringify(response));
        console.debug("响应已发送", {
          id,
          responseSize: JSON.stringify(response).length,
        });
      } catch (error) {
        console.error("发送响应失败", {
          id,
          error,
        });
      }
    } else {
      console.error("无法发送响应", {
        id,
        isConnected: this.connectionStatus,
        wsReadyState: this.ws?.readyState,
      });
    }
  }

  /**
   * 获取服务器状态
   */
  public getStatus(): EndpointConnectionStatus {
    const availableTools = this.mcpAdapter.getAllTools().length;

    return {
      connected: this.connectionStatus,
      initialized: this.serverInitialized,
      url: this.endpointUrl,
      availableTools,
      connectionState: this.connectionState,
      lastError: this.lastError,
    };
  }

  /**
   * 检查连接状态
   */
  public isConnected(): boolean {
    return this.connectionStatus;
  }

  /**
   * 主动断开小智连接
   */
  public async disconnect(): Promise<void> {
    console.info("主动断开小智连接");

    // 标记为主动断开，阻止自动重连
    this.manualDisconnect = true;
    // 取消可能挂起的自动重连
    this.cancelReconnect();

    // 清理 MCP 适配器
    await this.mcpAdapter.cleanup();

    // 清理 WebSocket 连接
    this.cleanupConnection();
  }

  /**
   * 重连小智接入点
   */
  public async reconnect(): Promise<void> {
    console.info(`重连小智接入点: ${sliceEndpoint(this.endpointUrl)}`);

    // 先断开连接
    this.disconnect();

    // 等待可配置的时间确保连接完全断开
    await new Promise((resolve) => setTimeout(resolve, this.reconnectDelay));

    // 重新连接
    await this.connect();
  }

  // ==================== 心跳保活 ====================

  /**
   * 启动心跳保活
   *
   * 定期发送 WebSocket 协议级 ping 控制帧，防止 NAT/负载均衡器因空闲超时关闭连接。
   * 同时设置 pong 超时检测，超时未收到响应则判定连接已断开并触发重连。
   */
  private startHeartbeat(): void {
    // 心跳间隔为 0 表示禁用心跳
    if (this.heartbeatInterval <= 0) {
      return;
    }

    // 先清理可能存在的旧定时器
    this.stopHeartbeat();

    this.heartbeatTimer = setInterval(() => {
      this.sendHeartbeat();
    }, this.heartbeatInterval);

    console.debug(`心跳保活已启动，间隔: ${this.heartbeatInterval}ms`);
  }

  /**
   * 发送一次心跳 ping
   */
  private sendHeartbeat(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }

    try {
      this.ws.ping();
    } catch (error) {
      console.error("发送心跳 ping 失败:", error);
      return;
    }

    // 设置 pong 超时定时器，超时未收到 pong 则判定连接已断开
    if (this.pongTimeoutTimer) {
      clearTimeout(this.pongTimeoutTimer);
    }
    this.pongTimeoutTimer = setTimeout(() => {
      console.warn(
        `心跳 pong 超时 (${this.heartbeatTimeout}ms)，判定连接已断开，准备重连`
      );
      // 强制终止连接，会触发 close 事件，进而触发自动重连
      try {
        this.ws?.terminate();
      } catch (error) {
        console.debug("terminate 时出现错误（已忽略）:", error);
      }
    }, this.heartbeatTimeout);
  }

  /**
   * 处理收到的 pong 响应
   */
  private handlePong(): void {
    if (this.pongTimeoutTimer) {
      clearTimeout(this.pongTimeoutTimer);
      this.pongTimeoutTimer = null;
    }
  }

  /**
   * 停止心跳保活
   */
  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.pongTimeoutTimer) {
      clearTimeout(this.pongTimeoutTimer);
      this.pongTimeoutTimer = null;
    }
  }

  // ==================== 自动重连 ====================

  /**
   * 安排一次自动重连
   *
   * 遵循以下规则：
   * - 未启用自动重连时不重连
   * - 已主动断开时不重连
   * - 达到最大重连次数限制时停止重连
   * - 使用 reconnectDelay 作为重连间隔
   */
  private scheduleReconnect(): void {
    // 未启用自动重连
    if (!this.autoReconnect) {
      console.debug("自动重连已禁用，不进行重连");
      return;
    }

    // 已主动断开
    if (this.manualDisconnect) {
      return;
    }

    // 取消可能已挂起的重连
    this.cancelReconnect();

    // 检查重连次数限制（0 表示不限制）
    if (
      this.maxReconnectAttempts > 0 &&
      this.reconnectAttempts >= this.maxReconnectAttempts
    ) {
      console.error(
        `已达到最大重连次数 (${this.maxReconnectAttempts})，停止重连`
      );
      this.lastError = `已达到最大重连次数 (${this.maxReconnectAttempts})`;
      return;
    }

    this.reconnectAttempts += 1;
    const attempt = this.reconnectAttempts;
    console.info(
      `将在 ${this.reconnectDelay}ms 后自动重连 (第 ${attempt} 次重连)`
    );

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.performReconnect().catch((error) => {
        console.error("自动重连失败:", error);
      });
    }, this.reconnectDelay);
  }

  /**
   * 执行自动重连
   */
  private async performReconnect(): Promise<void> {
    // 重连前再次检查是否已主动断开
    if (this.manualDisconnect) {
      return;
    }

    // 如果已经连接成功（例如其他路径已重连），则跳过
    if (this.connectionStatus) {
      return;
    }

    // 清理旧连接可能残留的 WebSocket 监听器，避免内存泄漏
    if (this.ws) {
      try {
        this.ws.removeAllListeners();
      } catch (error) {
        console.debug("清理旧 WebSocket 监听器时出错（已忽略）:", error);
      }
      this.ws = null;
    }

    try {
      this.connectionState = ConnectionState.RECONNECTING;
      await this.attemptConnection();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`自动重连失败: ${message}`);
      this.lastError = `自动重连失败: ${message}`;
      // 重连失败，继续安排下一次重连
      this.scheduleReconnect();
    }
  }

  /**
   * 取消挂起的自动重连
   */
  private cancelReconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  /**
   * 处理工具调用请求
   */
  private async handleToolCall(request: MCPMessage): Promise<void> {
    if (request.id === undefined || request.id === null) {
      throw new ToolCallErrorClass(
        ToolCallErrorCodeEnum.INVALID_PARAMS,
        "请求 ID 不能为空"
      );
    }

    const requestId = request.id;
    const startTime = Date.now();

    try {
      const params = validateToolCallParams(request.params);

      console.info("开始处理工具调用", {
        requestId,
        toolName: params.name,
        hasArguments: !!params.arguments,
      });

      const result = await this.executeToolWithTimeout(
        params.name,
        params.arguments || {},
        this.toolCallTimeout
      );

      this.sendResponse(requestId, {
        content: result.content || [
          { type: "text", text: JSON.stringify(result) },
        ],
        isError: result.isError || false,
      });

      console.info("工具调用成功", {
        requestId,
        toolName: params.name,
        duration: `${Date.now() - startTime}ms`,
      });
    } catch (error) {
      this.handleToolCallError(error, requestId, Date.now() - startTime);
    }
  }

  /**
   * 带超时控制的工具执行
   */
  private async executeToolWithTimeout(
    toolName: string,
    arguments_: Record<string, unknown>,
    timeoutMs = 30000
  ): Promise<ToolCallResult> {
    return new Promise((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        reject(
          new ToolCallErrorClass(
            ToolCallErrorCodeEnum.TIMEOUT,
            `工具调用超时 (${timeoutMs}ms): ${toolName}`
          )
        );
      }, timeoutMs);

      this.mcpAdapter
        .callTool(toolName, arguments_)
        .then((result: ToolCallResult) => {
          clearTimeout(timeoutId);
          resolve(result);
        })
        .catch((error: unknown) => {
          clearTimeout(timeoutId);

          const errorMessage =
            error instanceof Error ? error.message : String(error);

          if (errorMessage.includes("未找到工具")) {
            reject(
              new ToolCallErrorClass(
                ToolCallErrorCodeEnum.TOOL_NOT_FOUND,
                `工具不存在: ${toolName}`
              )
            );
          } else {
            reject(
              new ToolCallErrorClass(
                ToolCallErrorCodeEnum.TOOL_EXECUTION_ERROR,
                `工具执行失败: ${errorMessage}`
              )
            );
          }
        });
    });
  }

  /**
   * 处理工具调用错误
   */
  private handleToolCallError(
    error: unknown,
    requestId: string | number | undefined,
    duration: number
  ): void {
    let errorResponse: {
      code: number;
      message: string;
      data?: unknown;
    };

    if (error instanceof ToolCallErrorClass) {
      errorResponse = {
        code: error.code,
        message: error.message,
        data: error.data,
      };
    } else {
      const errorMessage = error instanceof Error ? error.message : "未知错误";
      errorResponse = {
        code: ToolCallErrorCodeEnum.TOOL_EXECUTION_ERROR,
        message: errorMessage,
        data: { originalError: String(error) || "null" },
      };
    }

    this.sendErrorResponse(requestId, errorResponse);

    console.error("工具调用失败", {
      requestId,
      duration: `${duration}ms`,
      error: errorResponse,
    });
  }

  /**
   * 发送错误响应
   */
  private sendErrorResponse(
    id: string | number | undefined,
    error: { code: number; message: string; data?: unknown }
  ): void {
    if (this.connectionStatus && this.ws?.readyState === WebSocket.OPEN) {
      const response = {
        jsonrpc: "2.0",
        id,
        error,
      };
      try {
        this.ws.send(JSON.stringify(response));
        console.debug("已发送错误响应:", response);
      } catch (sendError) {
        // 发送错误响应失败，记录日志但不抛出异常
        console.error("发送错误响应失败:", {
          id,
          errorResponse: error,
          sendError:
            sendError instanceof Error
              ? { message: sendError.message, stack: sendError.stack }
              : sendError,
        });
      }
    } else {
      console.error("无法发送错误响应", {
        id,
        isConnected: this.connectionStatus,
        wsReadyState: this.ws?.readyState,
      });
    }
  }
}
