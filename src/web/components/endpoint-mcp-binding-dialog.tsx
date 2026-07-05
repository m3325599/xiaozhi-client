/**
 * 接入点 MCP 服务绑定弹窗
 *
 * 让用户为指定接入点勾选可用的 MCP 服务。
 * - 勾选的 MCP 服务才会暴露给该接入点
 * - 未勾选任何服务时，该接入点不暴露任何 MCP 工具
 * - 点击"使用所有服务"可清除绑定（向后兼容：null 表示使用所有服务）
 */

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { apiClient } from "@/services/api";
import type { MCPServerStatus } from "@/types/frontend/api";
import {
  CheckCheckIcon,
  CheckIcon,
  Loader2Icon,
  ServerIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

interface EndpointMcpBindingDialogProps {
  /** 是否打开 */
  open: boolean;
  /** 接入点 URL */
  endpoint: string;
  /** 已配置的全部 MCP 服务列表（用于在弹窗中显示，由父组件提供以避免重复请求） */
  mcpServers: MCPServerStatus[];
  /** MCP 服务列表是否正在加载 */
  mcpServersLoading: boolean;
  /** 关闭弹窗回调 */
  onOpenChange: (open: boolean) => void;
  /** 绑定关系更新成功后的回调（用于父组件刷新本地状态） */
  onBindingUpdated?: (endpoint: string, services: string[] | null) => void;
}

/**
 * 接入点 MCP 服务绑定弹窗
 */
export function EndpointMcpBindingDialog({
  open,
  endpoint,
  mcpServers,
  mcpServersLoading,
  onOpenChange,
  onBindingUpdated,
}: EndpointMcpBindingDialogProps) {
  // 选中的服务名集合（null 表示使用所有服务，即未配置绑定）
  const [selectedServices, setSelectedServices] = useState<Set<string> | null>(
    null
  );
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // 标记是否为"使用所有服务"模式（即 services === null）
  const [useAllServices, setUseAllServices] = useState(false);

  /**
   * 加载指定接入点的当前绑定关系
   */
  const loadBinding = useCallback(
    async (targetEndpoint: string) => {
      setIsLoading(true);
      try {
        const result = await apiClient.getEndpointMcpBinding(targetEndpoint);
        if (result.services === null) {
          // null 表示使用所有服务
          setUseAllServices(true);
          // 选中集合初始化为所有可用服务（仅用于UI展示，提交时会以 useAllServices 为准）
          setSelectedServices(new Set(mcpServers.map((server) => server.name)));
        } else {
          setUseAllServices(false);
          setSelectedServices(new Set(result.services));
        }
      } catch (error) {
        console.error("获取接入点 MCP 绑定关系失败:", error);
        toast.error(
          error instanceof Error ? error.message : "获取接入点 MCP 绑定关系失败"
        );
        // 加载失败时默认使用所有服务
        setUseAllServices(true);
        setSelectedServices(new Set(mcpServers.map((server) => server.name)));
      } finally {
        setIsLoading(false);
      }
    },
    [mcpServers]
  );

  // 弹窗打开或 endpoint 变化时加载绑定关系
  useEffect(() => {
    if (open && endpoint) {
      loadBinding(endpoint);
    }
  }, [open, endpoint, loadBinding]);

  /**
   * 切换某个服务的选中状态
   */
  const toggleService = (serverName: string) => {
    // 一旦用户手动切换，就退出"使用所有服务"模式
    if (useAllServices) {
      setUseAllServices(false);
    }

    setSelectedServices((prev) => {
      const next = new Set(prev ?? new Set());
      if (next.has(serverName)) {
        next.delete(serverName);
      } else {
        next.add(serverName);
      }
      return next;
    });
  };

  /**
   * 全选当前可用的 MCP 服务
   */
  const handleSelectAll = () => {
    setUseAllServices(false);
    setSelectedServices(new Set(mcpServers.map((server) => server.name)));
  };

  /**
   * 全不选（该接入点不暴露任何 MCP 工具）
   */
  const handleSelectNone = () => {
    setUseAllServices(false);
    setSelectedServices(new Set());
  };

  /**
   * 切换为"使用所有服务"模式（清除绑定，向后兼容）
   */
  const handleUseAllServices = () => {
    setUseAllServices(true);
    setSelectedServices(new Set(mcpServers.map((server) => server.name)));
  };

  /**
   * 保存绑定关系
   */
  const handleSave = async () => {
    if (!endpoint) {
      return;
    }

    // useAllServices 为 true 时提交 null（使用所有服务）
    // 否则提交选中的服务名数组（可能是空数组）
    const servicesToSave: string[] | null = useAllServices
      ? null
      : Array.from(selectedServices ?? []);

    setIsSaving(true);
    try {
      await apiClient.updateEndpointMcpBinding(endpoint, servicesToSave);
      toast.success("接入点 MCP 服务绑定已更新");
      onBindingUpdated?.(endpoint, servicesToSave);
      onOpenChange(false);
    } catch (error) {
      console.error("更新接入点 MCP 绑定关系失败:", error);
      toast.error(
        error instanceof Error ? error.message : "更新接入点 MCP 绑定关系失败"
      );
    } finally {
      setIsSaving(false);
    }
  };

  // 已选中的数量（用于按钮显示）
  const selectedCount = useMemo(() => {
    if (useAllServices) {
      return mcpServers.length;
    }
    return selectedServices?.size ?? 0;
  }, [useAllServices, selectedServices, mcpServers.length]);

  // 总数
  const totalCount = mcpServers.length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[560px] max-h-[80vh] flex flex-col">
        <DialogHeader className="mb-2">
          <DialogTitle className="flex items-center gap-2">
            <ServerIcon className="size-5" />
            配置接入点可用的 MCP 服务
          </DialogTitle>
          <DialogDescription className="break-all">
            仅勾选的 MCP 服务会在此接入点上生效。
            {endpoint && (
              <span className="block mt-1 text-xs font-mono text-muted-foreground/80">
                {endpoint}
              </span>
            )}
          </DialogDescription>
        </DialogHeader>

        {/* 顶部操作按钮 */}
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleSelectAll}
            disabled={isLoading || isSaving || totalCount === 0}
            className="h-7 text-xs"
          >
            <CheckCheckIcon className="size-3.5 mr-1" />
            全选
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleSelectNone}
            disabled={isLoading || isSaving || totalCount === 0}
            className="h-7 text-xs"
          >
            全不选
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleUseAllServices}
            disabled={isLoading || isSaving || totalCount === 0}
            className="h-7 text-xs"
            title="清除绑定，该接入点将使用所有已配置的 MCP 服务（默认行为）"
          >
            使用所有服务
          </Button>
          <span className="ml-auto text-xs text-muted-foreground">
            已选 {selectedCount} / {totalCount}
          </span>
        </div>

        {/* 服务列表 */}
        <div className="flex-1 min-h-0">
          {isLoading || mcpServersLoading ? (
            <div className="flex items-center justify-center h-40 text-sm text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin mr-2" />
              正在加载 MCP 服务列表...
            </div>
          ) : totalCount === 0 ? (
            <div className="flex items-center justify-center h-40 text-sm text-muted-foreground">
              暂无已配置的 MCP 服务，请先在 MCP 服务管理中添加。
            </div>
          ) : (
            <div className="h-[300px] overflow-y-auto pr-2 border rounded-md">
              <div className="flex flex-col gap-1 p-1">
                {mcpServers.map((server) => {
                  const checked = selectedServices?.has(server.name) ?? false;
                  return (
                    <label
                      key={server.name}
                      htmlFor={`mcp-binding-${server.name}`}
                      className="flex items-center gap-3 p-2 rounded-md hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <Checkbox
                        id={`mcp-binding-${server.name}`}
                        checked={checked}
                        onCheckedChange={() => toggleService(server.name)}
                        disabled={isSaving}
                      />
                      <div className="flex flex-col flex-1 min-w-0">
                        <span className="text-sm font-medium truncate">
                          {server.name}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {server.connected
                            ? `已连接 · ${server.tools.length} 个工具`
                            : "未连接"}
                        </span>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* 当前模式提示 */}
        {useAllServices && totalCount > 0 && (
          <p className="text-xs text-blue-600 bg-blue-50 border border-blue-200 rounded p-2 mt-2">
            <CheckIcon className="size-3 inline mr-1" />
            当前为"使用所有服务"模式：该接入点会使用所有已配置的 MCP
            服务（包括后续新增的服务）。
          </p>
        )}

        <DialogFooter className="mt-2">
          <DialogClose asChild>
            <Button variant="outline" disabled={isSaving}>
              取消
            </Button>
          </DialogClose>
          <Button
            onClick={handleSave}
            disabled={isSaving || isLoading || mcpServersLoading || !endpoint}
          >
            {isSaving ? (
              <>
                <Loader2Icon className="size-4 animate-spin mr-2" />
                保存中...
              </>
            ) : (
              "保存"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
