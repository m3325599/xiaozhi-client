/**
 * 带过滤的共享 MCP 管理器适配器
 *
 * 在 SharedMCPAdapter 基础上增加按 MCP 服务白名单过滤工具的能力。
 * 底层仍共享同一个全局 MCPServiceManager 实例（节约连接资源），
 * 但 getAllTools() 只返回白名单内 MCP 服务提供的工具。
 *
 * 设计原则：共享连接，按端点过滤工具
 *
 * @example
 * ```typescript
 * const globalAdapter = new SharedMCPAdapter(globalMCPManager);
 * const filteredAdapter = new FilteredSharedMCPAdapter(globalAdapter, ["calculator", "datetime"]);
 * const endpoint = new Endpoint("ws://...", filteredAdapter);
 * ```
 */

import type {
  EnhancedToolInfo,
  IMCPServiceManager,
  ToolCallResult,
} from "./types.js";

/**
 * 带过滤的共享 MCP 管理器适配器
 *
 * 包装一个 IMCPServiceManager 实例（通常是 SharedMCPAdapter），
 * 在 getAllTools() 时按 allowedServiceNames 白名单过滤工具。
 * callTool() 不做过滤（工具调用时工具名已包含 serviceName 前缀，
 * 如果工具不在白名单内，getTools 不会返回它，小智服务端不会调用）。
 */
export class FilteredSharedMCPAdapter implements IMCPServiceManager {
  private isInitialized = false;
  /** 允许的 MCP 服务名集合，null 表示不过滤（使用所有服务） */
  private allowedServices: Set<string> | null = null;

  /**
   * 构造函数
   *
   * @param delegate - 被包装的 IMCPServiceManager 实例
   * @param allowedServiceNames - 允许的 MCP 服务名列表，null 或 undefined 表示不过滤
   */
  constructor(
    private delegate: IMCPServiceManager,
    allowedServiceNames: string[] | null | undefined
  ) {
    if (!delegate) {
      throw new Error("被包装的 IMCPServiceManager 不能为空");
    }

    // 构建白名单集合，null/undefined/空数组以外的有效列表才创建集合
    if (allowedServiceNames && allowedServiceNames.length > 0) {
      this.allowedServices = new Set(allowedServiceNames);
    }
    // 注意：空数组时不创建集合，意味着该接入点不使用任何 MCP 服务
    // 但为了语义清晰，空数组应表示"不使用任何服务"，所以需要区分
    // 这里用 allowedServices = null 表示"不过滤"，空 Set 表示"过滤掉所有"
    // 但空数组传入时 allowedServiceNames.length === 0，不会进入上面的分支
    // 需要特殊处理：空数组 → 空 Set（过滤掉所有服务）
    if (allowedServiceNames !== null && allowedServiceNames !== undefined) {
      // 显式传入了数组（包括空数组），创建集合
      this.allowedServices = new Set(allowedServiceNames);
    }
  }

  /**
   * 初始化适配器
   *
   * 委托给被包装的实例
   */
  async initialize(): Promise<void> {
    if (this.isInitialized) {
      return;
    }
    await this.delegate.initialize();
    this.isInitialized = true;
  }

  /**
   * 获取过滤后的工具列表
   *
   * 从被包装实例获取所有工具，然后按白名单过滤。
   * 工具名格式为 "serviceName__toolName"，通过解析前缀判断所属服务。
   */
  getAllTools(): EnhancedToolInfo[] {
    const allTools = this.delegate.getAllTools();

    // allowedServices 为 null 表示不过滤，返回所有工具
    if (this.allowedServices === null) {
      return allTools;
    }

    // 按白名单过滤
    return allTools.filter((tool) => {
      // EnhancedToolInfo 的 name 格式为 "serviceName__toolName"
      // 也可能有 serviceName 字段
      const serviceName =
        tool.serviceName ?? this.extractServiceName(tool.name);
      if (!serviceName) {
        // 无法解析服务名，保守起见不返回（避免泄漏未授权工具）
        return false;
      }
      return this.allowedServices!.has(serviceName);
    });
  }

  /**
   * 调用工具
   *
   * 直接委托给被包装实例。
   * 工具调用前不重复过滤，因为小智服务端只能看到 getAllTools() 返回的工具，
   * 不会调用未授权的工具。
   */
  async callTool(
    toolName: string,
    arguments_: Record<string, unknown>
  ): Promise<ToolCallResult> {
    return this.delegate.callTool(toolName, arguments_);
  }

  /**
   * 清理资源
   *
   * 委托给被包装实例，但不断开全局连接（由创建者管理）
   */
  async cleanup(): Promise<void> {
    this.isInitialized = false;
    // 不调用 delegate.cleanup()，因为底层连接由全局管理器管理
  }

  /**
   * 从工具名中解析服务名
   *
   * 工具名格式为 "serviceName__toolName"
   *
   * @param toolName - 工具名
   * @returns 服务名，解析失败返回 null
   */
  private extractServiceName(toolName: string): string | null {
    const separatorIndex = toolName.indexOf("__");
    if (separatorIndex === -1) {
      return null;
    }
    return toolName.substring(0, separatorIndex);
  }

  /**
   * 获取当前白名单（用于调试和测试）
   *
   * @returns 允许的服务名数组，null 表示不过滤
   */
  getAllowedServices(): string[] | null {
    if (this.allowedServices === null) {
      return null;
    }
    return Array.from(this.allowedServices);
  }
}
