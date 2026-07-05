import { GithubIcon, QQIcon } from "@/components/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { LogViewerDialog } from "@/components/log-viewer-dialog";
import {
  FileTextIcon,
  LaptopIcon,
  MoonIcon,
  SunIcon,
} from "lucide-react";
import { useTheme } from "next-themes";
import { VersionDisplay } from "./version-display";
import { useState } from "react";

// 主题选项配置
const THEME_OPTIONS = [
  { value: "light", label: "浅色", icon: SunIcon },
  { value: "dark", label: "深色", icon: MoonIcon },
  { value: "system", label: "跟随系统", icon: LaptopIcon },
] as const;

export function SiteHeader({ title }: { title: string }) {
  const [isLogDialogOpen, setIsLogDialogOpen] = useState(false);
  const { theme, setTheme } = useTheme();

  // 当前主题对应的图标（未挂载时默认显示系统图标，避免水合不一致）
  const CurrentThemeIcon =
    THEME_OPTIONS.find((option) => option.value === theme)?.icon ??
    LaptopIcon;

  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
        <h1 className="text-base font-medium">{title}</h1>
        <div className="flex flex-1 justify-end items-center gap-4">
          <VersionDisplay />
          {/* 主题切换按钮：支持跟随系统/浅色/深色 */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex items-center justify-center hover:cursor-pointer hover:text-primary transition-all duration-100"
                title="切换主题"
              >
                <CurrentThemeIcon size={20} className="text-slate-800" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {THEME_OPTIONS.map((option) => {
                const OptionIcon = option.icon;
                return (
                  <DropdownMenuItem
                    key={option.value}
                    onClick={() => setTheme(option.value)}
                    className={
                      theme === option.value
                        ? "bg-accent text-accent-foreground"
                        : ""
                    }
                  >
                    <OptionIcon size={16} className="mr-2" />
                    <span>{option.label}</span>
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
          <button
            type="button"
            onClick={() => setIsLogDialogOpen(true)}
            className="flex items-center gap-1 hover:cursor-pointer hover:text-primary transition-all duration-100"
            title="查看日志"
          >
            <FileTextIcon size={24} className="text-slate-800" />
          </button>
          <a
            href="https://qun.qq.com/universal-share/share?ac=1&authKey=c08PvS2zvAF1NN%2F%2BuaOi0ze1AElTIsvFBLwbWUMFc2ixjaZYxqZTUQHzipwd8Kka&busi_data=eyJncm91cENvZGUiOiIxMDU0ODg4NDczIiwidG9rZW4iOiJuSmJUN2cyUEVkNEQ5WXovM3RQbFVNcDluMGVibUNZTUQvL1RuQnFJRjBkZmRZQnRBRTdwU0szL3V2Y0dLc1ZmIiwidWluIjoiMzkxMTcyMDYwMCJ9&data=9cH6_zEC-sN3xYlwzKEWiYF71RLY9CId5taN-gy6XZo7axSlSWDpd1Ojui5hYMQKIgEJYSPw59XYgF5vH2wLog&svctype=4&tempid=h5_group_info"
            target="_blank"
            rel="noopener noreferrer"
          >
            <QQIcon size={24} className="text-slate-800" fill="currentColor" />
          </a>
          <a
            href="https://github.com/shenjingnan/xiaozhi-client"
            target="_blank"
            rel="noopener noreferrer"
          >
            <GithubIcon
              size={24}
              className="text-slate-800"
              fill="currentColor"
            />
          </a>
        </div>
      </header>
      <LogViewerDialog
        isOpen={isLogDialogOpen}
        onClose={() => setIsLogDialogOpen(false)}
      />
    </>
  );
}
