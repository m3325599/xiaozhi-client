import type { ConfigManager } from "@/config";
import type { ConnectionStatus, EndpointManager } from "@/endpoint";
import type { Context } from "hono";
/**
 * 接入点管理 Handler
 *
 * 负责处理接入点相关的 HTTP 请求，包括：
 * - 接入点连接状态查询
 * - 接入点连接和断开
 * - 接入点状态管理
 * - 接入点重连
 * - 接入点验证
 *
 * @see ../../../endpoint/index.js - EndpointManager 实现
 */
import type { Logger } from "../Logger.js";
import { logger } from "../Logger.js";
import type { EventBus } from "../services/event-bus.service.js";
import { getEventBus } from "../services/event-bus.service.js";
import type { AppContext } from "../types/hono.context.js";

/**
 * 验证结果类型定义
 */
interface ValidationResult {
  isValid: boolean;
  errors: string[];
}

/**
 * 端点 API 处理器
 * 支持通过 HTTP API 动态管理端点（添加、删除、连接、断开、查询状态）
 * 端点变更会自动同步到配置文件，确保重启后状态保持一致
 */
export class EndpointHandler {
  private logger: Logger;
  private endpointManager: EndpointManager;
  private configManager: ConfigManager;
  private eventBus: EventBus;

  constructor(endpointManager: EndpointManager, configManager: ConfigManager) {
    this.logger = logger;
    this.endpointManager = endpointManager;
    this.configManager = configManager;
    this.eventBus = getEventBus();
  }

  /**
   * 从请求体中解析端点参数
   * @param c Hono 上下文
   * @param errorErrorCode 错误码，用于区分不同操作的错误
   * @returns 解析结果，成功时包含 endpoint（以及可选的 name），失败时包含可直接返回的 Response
   */
  private async parseEndpointFromBody(
    c: Context<AppContext>,
    errorErrorCode: string
  ): Promise<
    | { ok: true; endpoint: string; name?: string }
    | { ok: false; response: Response }
  > {
    let body: { endpoint: string; name?: unknown };
    try {
      body = await c.req.json();
    } catch (error) {
      this.logger.error("JSON解析失败:", error);
      return {
        ok: false,
        response: c.fail(
          errorErrorCode,
          "JSON解析失败",
          error instanceof Error ? error.message : undefined,
          500
        ),
      };
    }

    const endpoint = body.endpoint;

    // 验证端点参数
    if (!endpoint || typeof endpoint !== "string") {
      return {
        ok: false,
        response: c.fail("INVALID_ENDPOINT", "端点参数无效", undefined, 500),
      };
    }

    // 解析可选的 name 字段（非字符串或未提供时为 undefined）
    const name =
      typeof body.name === "string" && body.name.trim()
        ? body.name.trim()
        : undefined;

    return { ok: true, endpoint, name };
  }

  /**
   * 验证端点 URL 格式
   * @param endpoint 端点 URL
   * @returns 验证结果
   */
  private validateEndpoint(endpoint: string): ValidationResult {
    const errors: string[] = [];

    if (!endpoint || typeof endpoint !== "string") {
      errors.push("端点必须是非空字符串");
      return { isValid: false, errors };
    }

    try {
      new URL(endpoint);
    } catch {
      errors.push("端点 URL 格式无效");
    }

    return { isValid: errors.length === 0, errors };
  }

  /**
   * 获取接入点状态
   * POST /api/endpoint/status
   */
  async getEndpointStatus(c: Context<AppContext>): Promise<Response> {
    const parseResult = await this.parseEndpointFromBody(
      c,
      "ENDPOINT_STATUS_READ_ERROR"
    );
    if (!parseResult.ok) {
      return parseResult.response;
    }

    const endpoint = parseResult.endpoint;
    this.logger.debug(`处理获取接入点状态请求: ${endpoint}`);
    try {
      // 获取连接状态
      const connectionStatus = this.endpointManager.getConnectionStatus();
      const endpointStatus = connectionStatus.find(
        (status: ConnectionStatus) => status.endpoint === endpoint
      );

      if (!endpointStatus) {
        return c.fail("ENDPOINT_NOT_FOUND", "端点不存在", undefined, 500);
      }

      this.logger.debug(`获取接入点状态成功: ${endpoint}`);
      return c.success(endpointStatus);
    } catch (error) {
      this.logger.error("获取接入点状态失败:", error);
      return c.fail(
        "ENDPOINT_STATUS_READ_ERROR",
        error instanceof Error ? error.message : "获取接入点状态失败",
        undefined,
        500
      );
    }
  }

  /**
   * 连接指定接入点
   * POST /api/endpoint/connect
   */
  async connectEndpoint(c: Context<AppContext>): Promise<Response> {
    const parseResult = await this.parseEndpointFromBody(
      c,
      "ENDPOINT_CONNECT_ERROR"
    );
    if (!parseResult.ok) {
      return parseResult.response;
    }

    const endpoint = parseResult.endpoint;
    this.logger.info(`处理接入点连接请求: ${endpoint}`);
    try {
      // 获取端点实例
      const endpointInstance = this.endpointManager.getEndpoint(endpoint);

      if (!endpointInstance) {
        return c.fail(
          "ENDPOINT_NOT_FOUND",
          "端点不存在，请先添加接入点",
          undefined,
          500
        );
      }

      // 执行连接操作
      await this.endpointManager.connect(endpoint);

      // 获取连接后的状态
      const updatedConnectionStatus =
        this.endpointManager.getConnectionStatus();
      const endpointStatus = updatedConnectionStatus.find(
        (status: ConnectionStatus) => status.endpoint === endpoint
      );

      if (!endpointStatus) {
        return c.fail(
          "ENDPOINT_STATUS_NOT_FOUND",
          "无法获取端点连接状态",
          undefined,
          500
        );
      }

      // 发送连接成功事件
      this.eventBus.emitEvent("endpoint:status:changed", {
        endpoint,
        connected: true,
        operation: "connect",
        success: true,
        message: "接入点连接成功",
        timestamp: Date.now(),
        source: "http-api",
      });

      this.logger.info(`接入点连接成功: ${endpoint}`);
      return c.success(endpointStatus);
    } catch (error) {
      this.logger.error("接入点连接失败:", error);
      return c.fail(
        "ENDPOINT_CONNECT_ERROR",
        error instanceof Error ? error.message : "接入点连接失败",
        undefined,
        500
      );
    }
  }

  /**
   * 断开指定接入点
   * POST /api/endpoint/disconnect
   */
  async disconnectEndpoint(c: Context<AppContext>): Promise<Response> {
    const parseResult = await this.parseEndpointFromBody(
      c,
      "ENDPOINT_DISCONNECT_ERROR"
    );
    if (!parseResult.ok) {
      return parseResult.response;
    }

    const endpoint = parseResult.endpoint;
    this.logger.info(`处理接入点断开请求: ${endpoint}`);
    try {
      // 获取端点实例
      const endpointInstance = this.endpointManager.getEndpoint(endpoint);

      if (!endpointInstance) {
        return c.fail("ENDPOINT_NOT_FOUND", "端点不存在", undefined, 500);
      }

      // 执行断开操作
      await this.endpointManager.disconnect(endpoint);

      // 获取断开后的状态
      const updatedConnectionStatus =
        this.endpointManager.getConnectionStatus();
      const endpointStatus = updatedConnectionStatus.find(
        (status: ConnectionStatus) => status.endpoint === endpoint
      );

      // 发送断开成功事件
      this.eventBus.emitEvent("endpoint:status:changed", {
        endpoint,
        connected: false,
        operation: "disconnect",
        success: true,
        message: "接入点断开成功",
        timestamp: Date.now(),
        source: "http-api",
      });

      this.logger.info(`接入点断开成功: ${endpoint}`);
      const fallbackStatus: ConnectionStatus = {
        endpoint,
        connected: false,
        initialized: true,
      };
      return c.success(endpointStatus || fallbackStatus);
    } catch (error) {
      this.logger.error("接入点断开失败:", error);
      return c.fail(
        "ENDPOINT_DISCONNECT_ERROR",
        error instanceof Error ? error.message : "接入点断开失败",
        undefined,
        500
      );
    }
  }

  /**
   * 添加新接入点
   * POST /api/endpoint/add
   * 流程：验证 URL → 检查存在性 → 创建实例 → 添加到管理器 → 连接 → 更新配置
   */
  async addEndpoint(c: Context<AppContext>): Promise<Response> {
    const parseResult = await this.parseEndpointFromBody(
      c,
      "ENDPOINT_ADD_ERROR"
    );
    if (!parseResult.ok) {
      return parseResult.response;
    }

    const endpoint = parseResult.endpoint;
    this.logger.info(`处理接入点添加请求: ${endpoint}`);

    try {
      // 1. 验证端点 URL 格式
      const validation = this.validateEndpoint(endpoint);
      if (!validation.isValid) {
        return c.fail(
          "INVALID_ENDPOINT_FORMAT",
          validation.errors.join(", "),
          undefined,
          500
        );
      }

      // 2. 检查端点是否已存在
      const existingEndpoint = this.endpointManager.getEndpoint(endpoint);
      if (existingEndpoint) {
        return c.fail("ENDPOINT_ALREADY_EXISTS", "端点已存在", undefined, 500);
      }

      // 3. 添加端点到管理器（使用 URL 字符串）
      this.endpointManager.addEndpoint(endpoint);
      this.logger.debug(`端点已添加到管理器: ${endpoint}`);

      // 4. 获取新添加的端点实例
      const newEndpoint = this.endpointManager.getEndpoint(endpoint);
      if (!newEndpoint) {
        return c.fail(
          "ENDPOINT_NOT_FOUND_AFTER_ADD",
          "端点添加后未找到",
          undefined,
          500
        );
      }

      // 5. 连接新端点
      try {
        await this.endpointManager.connect(endpoint);
        this.logger.debug(`端点已连接: ${endpoint}`);
      } catch (connectError) {
        this.logger.warn(
          `端点连接失败，但已添加到管理器: ${endpoint}`,
          connectError
        );
        // 连接失败不中断流程，端点已添加但未连接
      }

      // 6. 更新配置文件
      try {
        this.configManager.addMcpEndpoint(endpoint, parseResult.name);
        this.logger.debug(`端点已添加到配置文件: ${endpoint}`);
      } catch (configError) {
        this.logger.error(`添加端点到配置文件失败: ${endpoint}`, configError);
        // 配置更新失败，需要回滚：优先尝试断开连接，其次从管理器移除端点
        try {
          await newEndpoint.disconnect();
          this.logger.debug(`回滚时已断开端点连接: ${endpoint}`);
        } catch (disconnectError) {
          // 断开失败只记录警告，不影响后续回滚流程
          this.logger.warn(
            `回滚时断开端点连接失败，将继续从管理器移除端点: ${endpoint}`,
            disconnectError
          );
        }
        // 从管理器移除端点
        await this.endpointManager.removeEndpoint(newEndpoint);
        throw configError;
      }

      // 8. 获取连接后的状态
      const connectionStatus = this.endpointManager.getConnectionStatus();
      const endpointStatus = connectionStatus.find(
        (status: ConnectionStatus) => status.endpoint === endpoint
      );

      // 9. 发送事件通知
      this.eventBus.emitEvent("endpoint:status:changed", {
        endpoint,
        connected: endpointStatus?.connected ?? false,
        operation: "add",
        success: true,
        message: "接入点添加成功",
        timestamp: Date.now(),
        source: "http-api",
      });

      this.logger.info(`接入点添加成功: ${endpoint}`);

      const defaultEndpointStatus = {
        endpoint,
        connected: false,
        initialized: true,
      };
      return c.success(
        endpointStatus || defaultEndpointStatus,
        "接入点添加成功"
      );
    } catch (error) {
      this.logger.error("添加接入点失败:", error);
      return c.fail(
        "ENDPOINT_ADD_ERROR",
        error instanceof Error ? error.message : "添加接入点失败",
        undefined,
        500
      );
    }
  }

  /**
   * 移除接入点
   * POST /api/endpoint/remove
   * 流程：断开连接 → 从管理器移除 → 更新配置文件
   */
  async removeEndpoint(c: Context<AppContext>): Promise<Response> {
    const parseResult = await this.parseEndpointFromBody(
      c,
      "ENDPOINT_REMOVE_ERROR"
    );
    if (!parseResult.ok) {
      return parseResult.response;
    }

    const endpoint = parseResult.endpoint;
    this.logger.info(`处理接入点移除请求: ${endpoint}`);

    try {
      // 检查端点是否存在
      const endpointInstance = this.endpointManager.getEndpoint(endpoint);
      if (!endpointInstance) {
        return c.fail("ENDPOINT_NOT_FOUND", "端点不存在", undefined, 500);
      }

      // 记录断开前的连接状态
      const wasConnected = endpointInstance.isConnected();

      // 先从配置文件移除端点，确保配置与运行时状态保持一致
      try {
        this.configManager.removeMcpEndpoint(endpoint);
        this.logger.debug(`端点已从配置文件中移除: ${endpoint}`);
      } catch (error) {
        this.logger.error(`从配置文件移除端点失败: ${endpoint}`, error);
        // 配置更新失败是致命错误，中断移除操作
        throw error;
      }

      // 再从管理器移除端点
      // EndpointManager.removeEndpoint 内部会再次调用 disconnect（幂等操作）
      // 并清理状态和发射 endpointRemoved 事件
      await this.endpointManager.removeEndpoint(endpointInstance);
      this.logger.debug(`端点已从管理器中移除: ${endpoint}`);

      // 发送事件通知
      this.eventBus.emitEvent("endpoint:status:changed", {
        endpoint,
        connected: false,
        operation: "remove",
        success: true,
        message: "接入点移除成功",
        timestamp: Date.now(),
        source: "http-api",
      });

      this.logger.info(`接入点移除成功: ${endpoint}`);

      return c.success(
        {
          endpoint,
          operation: "removed",
          wasConnected,
        },
        "接入点移除成功"
      );
    } catch (error) {
      this.logger.error("移除接入点失败:", error);

      return c.fail(
        "ENDPOINT_REMOVE_ERROR",
        error instanceof Error ? error.message : "移除接入点失败",
        undefined,
        500
      );
    }
  }

  /**
   * 获取接入点的 MCP 服务绑定关系
   * POST /api/endpoint/mcp-binding/get
   *
   * 请求体：{ endpoint: string } - 接入点 URL
   * 返回值：{ endpoint, services } - services 为 string[] | null
   *   - null 表示该接入点使用所有可用的 MCP 服务
   *   - 空数组表示该接入点不使用任何 MCP 服务
   *   - 非空数组表示该接入点仅使用列出的 MCP 服务
   */
  async getMcpBinding(c: Context<AppContext>): Promise<Response> {
    const parseResult = await this.parseEndpointFromBody(
      c,
      "ENDPOINT_BINDING_READ_ERROR"
    );
    if (!parseResult.ok) {
      return parseResult.response;
    }

    const endpoint = parseResult.endpoint;
    this.logger.debug(`处理获取接入点 MCP 绑定请求: ${endpoint}`);

    try {
      // 检查端点是否存在
      const endpointInstance = this.endpointManager.getEndpoint(endpoint);
      if (!endpointInstance) {
        return c.fail("ENDPOINT_NOT_FOUND", "端点不存在", undefined, 500);
      }

      // 从 EndpointManager 获取运行时绑定关系
      // 未配置返回 undefined，统一转为 null 表示"使用所有服务"
      const services =
        this.endpointManager.getEndpointMcpBinding(endpoint) ?? null;

      return c.success({
        endpoint,
        services,
      });
    } catch (error) {
      this.logger.error("获取接入点 MCP 绑定失败:", error);
      return c.fail(
        "ENDPOINT_BINDING_READ_ERROR",
        error instanceof Error ? error.message : "获取接入点 MCP 绑定失败",
        undefined,
        500
      );
    }
  }

  /**
   * 获取所有接入点的 MCP 服务绑定关系
   * POST /api/endpoint/mcp-binding/list
   *
   * 返回值：{ bindings: Record<string, string[] | null> }
   *   - key 为接入点 URL
   *   - value 为允许的服务名列表，null 表示使用所有服务
   */
  async listMcpBindings(c: Context<AppContext>): Promise<Response> {
    this.logger.debug("处理获取所有接入点 MCP 绑定请求");

    try {
      const bindings = this.endpointManager.getAllEndpointMcpBindings();
      return c.success({ bindings });
    } catch (error) {
      this.logger.error("获取所有接入点 MCP 绑定失败:", error);
      return c.fail(
        "ENDPOINT_BINDING_READ_ERROR",
        error instanceof Error ? error.message : "获取所有接入点 MCP 绑定失败",
        undefined,
        500
      );
    }
  }

  /**
   * 更新接入点的 MCP 服务绑定关系
   * POST /api/endpoint/mcp-binding/update
   *
   * 请求体：
   *   { endpoint: string, services: string[] | null }
   *   - services 为 null 表示使用所有服务（清除绑定）
   *   - services 为空数组表示不使用任何服务
   *   - services 为非空数组表示仅使用列出的服务
   *
   * 流程：
   *   1. 验证参数
   *   2. 更新 EndpointManager（会触发该端点的重连以同步新工具列表）
   *   3. 持久化到配置文件
   */
  async updateMcpBinding(c: Context<AppContext>): Promise<Response> {
    let body: { endpoint: string; services: string[] | null };
    try {
      body = await c.req.json();
    } catch (error) {
      this.logger.error("JSON 解析失败:", error);
      return c.fail(
        "ENDPOINT_BINDING_UPDATE_ERROR",
        "JSON 解析失败",
        error instanceof Error ? error.message : undefined,
        500
      );
    }

    const { endpoint, services } = body;

    // 验证 endpoint 参数
    if (!endpoint || typeof endpoint !== "string") {
      return c.fail("INVALID_ENDPOINT", "端点参数无效", undefined, 500);
    }

    // 验证 services 参数：必须是数组或 null
    if (services !== null && !Array.isArray(services)) {
      return c.fail(
        "INVALID_SERVICES",
        "services 参数无效，必须是数组或 null",
        undefined,
        500
      );
    }

    // 验证 services 数组元素必须都是字符串
    if (Array.isArray(services)) {
      for (const svc of services) {
        if (typeof svc !== "string" || !svc) {
          return c.fail(
            "INVALID_SERVICES",
            "services 数组中的每个元素必须是非空字符串",
            undefined,
            500
          );
        }
      }
    }

    this.logger.info(
      `处理更新接入点 MCP 绑定请求: ${endpoint}, 服务数: ${
        services === null ? "null（全部）" : services.length
      }`
    );

    try {
      // 检查端点是否存在
      const endpointInstance = this.endpointManager.getEndpoint(endpoint);
      if (!endpointInstance) {
        return c.fail("ENDPOINT_NOT_FOUND", "端点不存在", undefined, 500);
      }

      // 记录更新前的连接状态，用于事件通知
      const wasConnected = endpointInstance.isConnected();

      // 1. 更新 EndpointManager（会触发该端点的重连以同步新工具列表）
      await this.endpointManager.updateEndpointMcpBinding(endpoint, services);

      // 2. 持久化到配置文件
      try {
        this.configManager.updateEndpointMcpBinding(endpoint, services);
        this.logger.debug(`端点 MCP 绑定已持久化: ${endpoint}`);
      } catch (configError) {
        this.logger.error(`持久化端点 MCP 绑定失败: ${endpoint}`, configError);
        // 配置持久化失败不影响运行时，只记录错误
        // 这里不回滚运行时状态，因为运行时已经更新成功
        // 用户可以重试持久化操作
      }

      // 发送事件通知
      this.eventBus.emitEvent("endpoint:status:changed", {
        endpoint,
        connected: wasConnected,
        operation: "mcp_binding_update",
        success: true,
        message: "接入点 MCP 绑定更新成功",
        timestamp: Date.now(),
        source: "http-api",
      });

      this.logger.info(`接入点 MCP 绑定更新成功: ${endpoint}`);

      return c.success(
        {
          endpoint,
          services,
        },
        "接入点 MCP 绑定更新成功"
      );
    } catch (error) {
      this.logger.error("更新接入点 MCP 绑定失败:", error);
      return c.fail(
        "ENDPOINT_BINDING_UPDATE_ERROR",
        error instanceof Error ? error.message : "更新接入点 MCP 绑定失败",
        undefined,
        500
      );
    }
  }

  /**
   * 更新接入点的名称
   * POST /api/endpoint/name/update
   *
   * 请求体：{ endpoint: string, name: string | null }
   *   - name 为 null 或空字符串表示删除名称（回退为显示 URL）
   *   - name 为非空字符串表示设置/更新名称
   */
  async updateEndpointName(c: Context<AppContext>): Promise<Response> {
    let body: { endpoint: string; name: string | null };
    try {
      body = await c.req.json();
    } catch (error) {
      this.logger.error("JSON 解析失败:", error);
      return c.fail(
        "ENDPOINT_NAME_UPDATE_ERROR",
        "JSON 解析失败",
        error instanceof Error ? error.message : undefined,
        500
      );
    }

    const { endpoint, name } = body;

    // 验证 endpoint 参数
    if (!endpoint || typeof endpoint !== "string") {
      return c.fail("INVALID_ENDPOINT", "端点参数无效", undefined, 500);
    }

    // 验证 name 参数：必须是字符串或 null
    if (name !== null && typeof name !== "string") {
      return c.fail(
        "INVALID_NAME",
        "name 参数无效，必须是字符串或 null",
        undefined,
        500
      );
    }

    this.logger.info(
      `处理更新接入点名称请求: ${endpoint}, name=${
        name === null || name.trim() === "" ? "(删除)" : name
      }`
    );

    try {
      // 检查端点是否存在
      const endpointInstance = this.endpointManager.getEndpoint(endpoint);
      if (!endpointInstance) {
        return c.fail("ENDPOINT_NOT_FOUND", "端点不存在", undefined, 500);
      }

      // 持久化到配置文件
      this.configManager.updateEndpointName(endpoint, name);

      // 发送事件通知
      this.eventBus.emitEvent("endpoint:status:changed", {
        endpoint,
        connected: endpointInstance.isConnected(),
        operation: "name_update",
        success: true,
        message: "接入点名称更新成功",
        timestamp: Date.now(),
        source: "http-api",
      });

      this.logger.info(`接入点名称更新成功: ${endpoint}`);

      // 返回最终的名称（删除后为 null）
      const finalName = this.configManager.getEndpointName(endpoint) ?? null;

      return c.success(
        {
          endpoint,
          name: finalName,
        },
        "接入点名称更新成功"
      );
    } catch (error) {
      this.logger.error("更新接入点名称失败:", error);
      return c.fail(
        "ENDPOINT_NAME_UPDATE_ERROR",
        error instanceof Error ? error.message : "更新接入点名称失败",
        undefined,
        500
      );
    }
  }
}
