import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { EndpointMcpBindingDialog } from "@/components/endpoint-mcp-binding-dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { type EndpointStatusResponse, apiClient } from "@/services/api";
import {
  useConfig,
  useConfigActions,
  useEndpointNames,
  useMcpEndpoint,
  useMcpServersWithStatus,
} from "@/stores/config";
import {
  BadgeInfoIcon,
  CopyIcon,
  Loader2Icon,
  PencilIcon,
  PlusIcon,
  ServerIcon,
  SettingsIcon,
  TrashIcon,
  WifiIcon,
  WifiOffIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

// 接入点状态接口
interface EndpointState {
  connected: boolean;
  isOperating: boolean;
  lastOperation: {
    type: "connect" | "disconnect" | "reconnect" | null;
    success: boolean;
    message: string;
    timestamp: number;
  };
}

const sliceEndpoint = (endpoint: string) => {
  return `${endpoint.slice(0, 30)}...${endpoint.slice(-10)}`;
};

// 验证接入点格式
const validateEndpoint = (endpoint: string): string | null => {
  if (!endpoint.trim()) {
    return "请输入接入点地址";
  }

  // 检查是否是有效的 WebSocket URL
  if (!endpoint.startsWith("ws://") && !endpoint.startsWith("wss://")) {
    return "接入点格式无效，请输入正确的WebSocket URL (ws:// 或 wss://)";
  }

  // 检查是否是有效的 URL
  try {
    new URL(endpoint);
  } catch {
    return "接入点格式无效，请输入正确的URL格式";
  }

  return null; // 验证通过
};

export function McpEndpointSettingButton() {
  const [open, setOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [endpointToDelete, setEndpointToDelete] = useState<string>("");
  const [isDeleting, setIsDeleting] = useState(false);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [newEndpoint, setNewEndpoint] = useState("");
  const [newEndpointName, setNewEndpointName] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  const [validationError, setValidationError] = useState("");

  // 接入点 MCP 服务绑定弹窗状态
  const [bindingDialogOpen, setBindingDialogOpen] = useState(false);
  const [bindingEndpoint, setBindingEndpoint] = useState<string>("");
  // 接入点与 MCP 服务绑定关系的本地缓存（用于在列表中显示徽章）
  const [endpointBindings, setEndpointBindings] = useState<
    Record<string, string[] | null>
  >({});

  // 接入点名称编辑弹窗状态
  const [editNameDialogOpen, setEditNameDialogOpen] = useState(false);
  const [editingEndpoint, setEditingEndpoint] = useState<string>("");
  const [editingName, setEditingName] = useState("");
  const [isSavingName, setIsSavingName] = useState(false);

  // 接入点状态管理
  const [endpointStates, setEndpointStates] = useState<
    Record<string, EndpointState>
  >({});

  const config = useConfig();
  const mcpEndpoint = useMcpEndpoint();
  const endpointNames = useEndpointNames() ?? {};
  const { refreshConfig } = useConfigActions();
  // MCP 服务列表（带连接状态）
  const { servers: mcpServers, loading: mcpServersLoading } =
    useMcpServersWithStatus();

  // 获取接入点状态
  const fetchEndpointStatus = useCallback(
    async (endpoint: string): Promise<EndpointStatusResponse> => {
      try {
        return await apiClient.getEndpointStatus(endpoint);
      } catch (error) {
        console.error(`获取接入点状态失败: ${endpoint}`, error);
        // 返回默认状态
        return {
          endpoint,
          connected: false,
          initialized: false,
          isReconnecting: false,
          reconnectAttempts: 0,
          reconnectDelay: 0,
        };
      }
    },
    []
  );

  // 更新接入点状态
  const updateEndpointState = useCallback(
    (endpoint: string, updates: Partial<EndpointState>) => {
      setEndpointStates((prev) => ({
        ...prev,
        [endpoint]: {
          ...prev[endpoint],
          ...updates,
        },
      }));
    },
    []
  );

  // 初始化接入点状态
  const initializeEndpointStates = useCallback(
    async (endpoints: string[]) => {
      const states: Record<string, EndpointState> = {};

      for (const endpoint of endpoints) {
        try {
          const status = await fetchEndpointStatus(endpoint);
          states[endpoint] = {
            connected: status.connected,
            isOperating: false,
            lastOperation: {
              type: null,
              success: false,
              message: "",
              timestamp: 0,
            },
          };
        } catch (error) {
          states[endpoint] = {
            connected: false,
            isOperating: false,
            lastOperation: {
              type: null,
              success: false,
              message: "",
              timestamp: 0,
            },
          };
        }
      }

      setEndpointStates(states);
    },
    [fetchEndpointStatus]
  );

  // 连接接入点
  const handleConnect = async (endpoint: string) => {
    updateEndpointState(endpoint, { isOperating: true });

    try {
      await apiClient.connectEndpoint(endpoint);
      updateEndpointState(endpoint, {
        connected: true,
        isOperating: false,
        lastOperation: {
          type: "connect",
          success: true,
          message: "连接成功",
          timestamp: Date.now(),
        },
      });
      toast.success("接入点连接成功");
    } catch (error) {
      updateEndpointState(endpoint, {
        isOperating: false,
        lastOperation: {
          type: "connect",
          success: false,
          message: error instanceof Error ? error.message : "连接失败",
          timestamp: Date.now(),
        },
      });
      toast.error(error instanceof Error ? error.message : "接入点连接失败");
    }
  };

  // 断开接入点
  const handleDisconnect = async (endpoint: string) => {
    updateEndpointState(endpoint, { isOperating: true });

    try {
      await apiClient.disconnectEndpoint(endpoint);
      updateEndpointState(endpoint, {
        connected: false,
        isOperating: false,
        lastOperation: {
          type: "disconnect",
          success: true,
          message: "断开成功",
          timestamp: Date.now(),
        },
      });
      toast.success("接入点断开成功");
    } catch (error) {
      updateEndpointState(endpoint, {
        isOperating: false,
        lastOperation: {
          type: "disconnect",
          success: false,
          message: error instanceof Error ? error.message : "断开失败",
          timestamp: Date.now(),
        },
      });
      toast.error(error instanceof Error ? error.message : "接入点断开失败");
    }
  };

  // 复制接入点地址到剪贴板
  const handleCopy = async (endpoint: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(endpoint);
        toast.success("接入点地址已复制到剪贴板");
      } else {
        // 降级方案：使用传统的复制方法
        const textArea = document.createElement("textarea");
        textArea.value = endpoint;
        textArea.style.position = "fixed";
        textArea.style.opacity = "0";
        document.body.appendChild(textArea);
        textArea.select();
        const successful = document.execCommand("copy");
        document.body.removeChild(textArea);
        if (successful) {
          toast.success("接入点地址已复制到剪贴板");
        } else {
          throw new Error("复制命令执行失败");
        }
      }
    } catch (error) {
      console.error("复制失败:", error);
      toast.error("复制失败，请手动复制");
    }
  };

  // 删除接入点
  const handleDeleteEndpoint = async () => {
    setIsDeleting(true);
    try {
      // 调用后端 API 删除接入点
      await apiClient.removeEndpoint(endpointToDelete);

      // 刷新配置数据以更新 mcpEndpoints 列表
      await refreshConfig();

      // 从本地状态中移除该接入点
      setEndpointStates((prev) => {
        const newStates = { ...prev };
        delete newStates[endpointToDelete];
        return newStates;
      });

      toast.success("接入点已删除");
      setDeleteConfirmOpen(false);
      setEndpointToDelete("");
    } catch (error) {
      console.error("删除接入点失败:", error);
      toast.error(error instanceof Error ? error.message : "删除接入点失败");
    } finally {
      setIsDeleting(false);
    }
  };

  // 添加新接入点
  const handleAddEndpoint = async () => {
    const error = validateEndpoint(newEndpoint);
    if (error) {
      setValidationError(error);
      return;
    }

    // 检查是否与现有接入点重复
    const currentEndpoints = Array.isArray(mcpEndpoint)
      ? mcpEndpoint
      : [mcpEndpoint];
    if (currentEndpoints.includes(newEndpoint)) {
      setValidationError("该接入点已存在");
      return;
    }

    if (!config) {
      toast.error("配置数据未加载，请稍后重试");
      return;
    }

    setIsAdding(true);
    try {
      // 调用后端 API 添加接入点（可选传名称）
      const trimmedName = newEndpointName.trim();
      const endpointStatus = await apiClient.addEndpoint(
        newEndpoint,
        trimmedName || undefined
      );

      // 刷新配置数据以更新 mcpEndpoints 列表和 endpointNames
      await refreshConfig();

      // 初始化新接入点的状态
      setEndpointStates((prev) => ({
        ...prev,
        [newEndpoint]: {
          connected: endpointStatus.connected,
          isOperating: false,
          lastOperation: {
            type: null,
            success: false,
            message: "",
            timestamp: 0,
          },
        },
      }));

      toast.success("接入点添加成功");
      setAddDialogOpen(false);
      setNewEndpoint("");
      setNewEndpointName("");
      setValidationError("");
    } catch (error) {
      console.error("添加接入点失败:", error);
      toast.error(error instanceof Error ? error.message : "添加接入点失败");
    } finally {
      setIsAdding(false);
    }
  };

  // 打开添加接入点对话框
  const openAddDialog = () => {
    setNewEndpoint("");
    setNewEndpointName("");
    setValidationError("");
    setAddDialogOpen(true);
  };

  // 打开编辑名称对话框
  const openEditNameDialog = (endpoint: string) => {
    setEditingEndpoint(endpoint);
    setEditingName(endpointNames[endpoint] ?? "");
    setEditNameDialogOpen(true);
  };

  // 更新接入点名称
  const handleUpdateEndpointName = async () => {
    const trimmedName = editingName.trim();
    setIsSavingName(true);
    try {
      await apiClient.updateEndpointName(editingEndpoint, trimmedName || null);
      // 刷新配置以同步 endpointNames
      await refreshConfig();
      toast.success("接入点名称已更新");
      setEditNameDialogOpen(false);
      setEditingEndpoint("");
      setEditingName("");
    } catch (error) {
      console.error("更新接入点名称失败:", error);
      toast.error(
        error instanceof Error ? error.message : "更新接入点名称失败"
      );
    } finally {
      setIsSavingName(false);
    }
  };

  // 处理输入变化
  const handleInputChange = (value: string) => {
    setNewEndpoint(value);
    if (validationError) {
      setValidationError("");
    }
  };

  // 打开删除确认对话框
  const openDeleteConfirm = (endpoint: string) => {
    setEndpointToDelete(endpoint);
    setDeleteConfirmOpen(true);
  };

  // 打开接入点 MCP 服务绑定弹窗
  const openBindingDialog = (endpoint: string) => {
    setBindingEndpoint(endpoint);
    setBindingDialogOpen(true);
  };

  // 绑定关系更新成功后的回调（更新本地缓存）
  const handleBindingUpdated = useCallback(
    (endpoint: string, services: string[] | null) => {
      setEndpointBindings((prev) => ({
        ...prev,
        [endpoint]: services,
      }));
    },
    []
  );

  // 加载所有接入点的绑定关系（用于在列表中显示徽章）
  const loadEndpointBindings = useCallback(async () => {
    try {
      const result = await apiClient.listEndpointMcpBindings();
      setEndpointBindings(result.bindings ?? {});
    } catch (error) {
      console.error("获取接入点 MCP 绑定关系列表失败:", error);
      // 加载失败不阻塞用户操作，使用空对象作为默认值
      setEndpointBindings({});
    }
  }, []);

  const mcpEndpoints = useMemo(() => {
    let list: string[] = [];
    if (Array.isArray(mcpEndpoint)) list = mcpEndpoint;
    if (typeof mcpEndpoint === "string" && mcpEndpoint.length) {
      list.push(mcpEndpoint);
    }
    return list;
  }, [mcpEndpoint]);

  // 当对话框打开时，初始化接入点状态和绑定关系
  useEffect(() => {
    if (open && mcpEndpoints.length > 0) {
      initializeEndpointStates(mcpEndpoints);
      loadEndpointBindings();
    }
  }, [open, mcpEndpoints, initializeEndpointStates, loadEndpointBindings]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="secondary" size="icon" className="size-8">
          <SettingsIcon className="size-4" />
        </Button>
      </DialogTrigger>
      <DialogContent className="min-w-[600px] max-w-[800px] max-h-[80vh] overflow-y-auto">
        <DialogHeader className="mb-4">
          <DialogTitle>配置小智服务端接入点</DialogTitle>
          <DialogDescription>
            管理小智服务端接入点，可配置每个接入点可用的 MCP 服务。
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {mcpEndpoints.map((item) => {
            const endpointState = endpointStates[item];
            const isConnected = endpointState?.connected || false;
            const isOperating = endpointState?.isOperating || false;
            // 当前接入点的 MCP 绑定关系
            const binding = endpointBindings[item];
            const isUnbound = binding === undefined;
            const bindingCount = Array.isArray(binding) ? binding.length : 0;
            const bindingLabel = isUnbound
              ? "全部 MCP"
              : bindingCount === 0
                ? "无 MCP"
                : `${bindingCount} 个 MCP`;
            // 当前接入点的自定义名称
            const endpointName = endpointNames[item];

            return (
              <div
                key={item}
                className="flex flex-col sm:flex-row items-start sm:items-center justify-between p-4 bg-muted/50 rounded-md font-mono gap-3 transition-all duration-200 hover:bg-muted"
              >
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2 sm:gap-3 flex-1 min-w-0">
                  <div className="flex flex-col gap-0.5 flex-1 min-w-0">
                    {endpointName && (
                      <span className="text-sm sm:text-base font-medium text-foreground truncate">
                        {endpointName}
                      </span>
                    )}
                    <span
                      className={`text-ellipsis overflow-hidden whitespace-nowrap text-muted-foreground ${
                        endpointName
                          ? "text-xs sm:text-sm"
                          : "text-sm sm:text-base"
                      }`}
                    >
                      {sliceEndpoint(item)}
                    </span>
                  </div>
                  {/* 连接状态显示 */}
                  <Badge
                    className={`flex items-center gap-1 transition-all duration-200 text-xs sm:text-sm ${
                      isConnected
                        ? "bg-green-100 text-green-800 border-green-200 hover:text-green-800 hover:border-green-200 hover:bg-green-100 dark:bg-green-950/60 dark:text-green-300 dark:border-green-800 dark:hover:bg-green-950 dark:hover:text-green-200 dark:hover:border-green-700"
                        : "bg-gray-100 text-gray-600 border-gray-200 hover:bg-gray-100 hover:text-gray-600 hover:border-gray-200 dark:bg-gray-800/60 dark:text-gray-300 dark:border-gray-700 dark:hover:bg-gray-800 dark:hover:text-gray-200 dark:hover:border-gray-600"
                    }`}
                  >
                    {isOperating ? (
                      <Loader2Icon className="size-3 animate-spin" />
                    ) : isConnected ? (
                      <WifiIcon className="size-3" />
                    ) : (
                      <WifiOffIcon className="size-3" />
                    )}
                    {isOperating ? "操作中" : isConnected ? "已连接" : "未连接"}
                  </Badge>
                  {/* MCP 服务绑定徽章 */}
                  <Badge
                    variant="outline"
                    title={
                      isUnbound
                        ? "未配置绑定，使用所有 MCP 服务"
                        : bindingCount === 0
                          ? "未勾选任何 MCP 服务"
                          : `已绑定 ${bindingCount} 个 MCP 服务：${binding?.join(", ")}`
                    }
                    className={`flex items-center gap-1 text-xs ${
                      isUnbound
                        ? "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800"
                        : bindingCount === 0
                          ? "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800"
                          : "bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800"
                    }`}
                  >
                    <ServerIcon className="size-3" />
                    {bindingLabel}
                  </Badge>
                </div>
                <div className="flex items-center gap-1 sm:gap-2 flex-wrap justify-end">
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={() => handleCopy(item)}
                    title="复制完整地址"
                    className="transition-all duration-200 hover:scale-105"
                  >
                    <CopyIcon className="size-4" />
                  </Button>
                  {/* 编辑名称按钮 */}
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={() => openEditNameDialog(item)}
                    title={endpointName ? "编辑名称" : "设置名称"}
                    className="transition-all duration-200 hover:scale-105 hover:text-blue-600"
                  >
                    <PencilIcon className="size-4" />
                  </Button>
                  {/* 配置 MCP 服务按钮 */}
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={() => openBindingDialog(item)}
                    title="配置此接入点可用的 MCP 服务"
                    className="transition-all duration-200 hover:scale-105 hover:text-blue-600"
                  >
                    <ServerIcon className="size-4" />
                  </Button>
                  {/* 连接/断开按钮 */}
                  {isConnected ? (
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => handleDisconnect(item)}
                      title="断开连接"
                      disabled={isOperating}
                      className="text-red-600 hover:text-red-700 hover:bg-red-50 transition-all duration-200 hover:scale-105 disabled:scale-100 disabled:opacity-50"
                    >
                      {isOperating ? (
                        <Loader2Icon className="size-4 animate-spin" />
                      ) : (
                        <WifiOffIcon className="size-4" />
                      )}
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => handleConnect(item)}
                      title="连接"
                      disabled={isOperating}
                      className="text-green-600 hover:text-green-700 hover:bg-green-50 transition-all duration-200 hover:scale-105 disabled:scale-100 disabled:opacity-50"
                    >
                      {isOperating ? (
                        <Loader2Icon className="size-4 animate-spin" />
                      ) : (
                        <WifiIcon className="size-4" />
                      )}
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={() => openDeleteConfirm(item)}
                    title="删除此接入点"
                    className="transition-all duration-200 hover:scale-105 hover:text-red-600"
                  >
                    <TrashIcon className="size-4 text-red-500" />
                  </Button>
                </div>
              </div>
            );
          })}
          {mcpEndpoints.length === 0 && (
            <div className="flex flex-col items-center flex-1 text-sm text-muted-foreground text-center justify-center gap-2">
              <BadgeInfoIcon />
              <span>暂无接入点，请添加</span>
            </div>
          )}
          <div className="flex flex-col sm:flex-row items-center gap-2 mt-4">
            <Button
              className="flex-1 flex items-center gap-2"
              onClick={openAddDialog}
            >
              <PlusIcon className="size-4" />
              <span className="text-sm sm:text-base">添加小智服务端接入点</span>
            </Button>
            <Button
              variant="outline"
              className="flex-1 flex items-center gap-2"
              onClick={() =>
                window.open("https://xiaozhi.me/console/agents", "_blank")
              }
            >
              <span className="text-sm sm:text-base">打开小智服务端</span>
            </Button>
          </div>
        </div>
      </DialogContent>

      {/* 删除确认对话框 */}
      <AlertDialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除接入点</AlertDialogTitle>
            <AlertDialogDescription>
              确定要删除接入点 "{sliceEndpoint(endpointToDelete)}"
              吗？此操作无法撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteEndpoint}
              disabled={isDeleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isDeleting ? "删除中..." : "确定删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 添加接入点对话框 */}
      <Dialog open={addDialogOpen} onOpenChange={setAddDialogOpen}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle>添加新的接入点</DialogTitle>
            <DialogDescription>
              请输入小智服务端接入点地址，可设置一个便于识别的名称
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="space-y-2">
              <Input
                placeholder="接入点名称（可选），例如：客厅音箱、卧室设备"
                value={newEndpointName}
                onChange={(e) => setNewEndpointName(e.target.value)}
                disabled={isAdding}
                className="text-sm"
              />
            </div>
            <div className="space-y-2">
              <Input
                placeholder="请输入接入点地址，例如：wss://api.xiaozhi.me/mcp/?token=... 或 ws(s)://<hostname>:<port>"
                value={newEndpoint}
                onChange={(e) => handleInputChange(e.target.value)}
                disabled={isAdding}
                className="font-mono text-sm"
              />
              {validationError && (
                <p className="text-sm text-red-500">{validationError}</p>
              )}
            </div>
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" disabled={isAdding}>
                取消
              </Button>
            </DialogClose>
            <Button
              onClick={handleAddEndpoint}
              disabled={isAdding || !newEndpoint.trim()}
            >
              {isAdding ? "添加中..." : "确定"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 编辑接入点名称对话框 */}
      <Dialog open={editNameDialogOpen} onOpenChange={setEditNameDialogOpen}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle>编辑接入点名称</DialogTitle>
            <DialogDescription>
              为接入点设置一个便于识别的名称（如"客厅音箱"），留空则恢复显示 URL
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="space-y-2">
              <Input
                placeholder="请输入接入点名称"
                value={editingName}
                onChange={(e) => setEditingName(e.target.value)}
                disabled={isSavingName}
                className="text-sm"
                autoFocus
              />
              <p className="text-xs text-muted-foreground break-all font-mono">
                {sliceEndpoint(editingEndpoint)}
              </p>
            </div>
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" disabled={isSavingName}>
                取消
              </Button>
            </DialogClose>
            <Button onClick={handleUpdateEndpointName} disabled={isSavingName}>
              {isSavingName ? "保存中..." : "保存"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 接入点 MCP 服务绑定对话框 */}
      <EndpointMcpBindingDialog
        open={bindingDialogOpen}
        endpoint={bindingEndpoint}
        mcpServers={mcpServers}
        mcpServersLoading={mcpServersLoading}
        onOpenChange={setBindingDialogOpen}
        onBindingUpdated={handleBindingUpdated}
      />
    </Dialog>
  );
}
