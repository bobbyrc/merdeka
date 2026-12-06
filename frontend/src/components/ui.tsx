import React, { useState } from "react";
import { ExternalLink, FileSearch, FolderOpen } from "lucide-react";
import { SystemService } from "../lib/api";

export interface ButtonProps {
  children: React.ReactNode;
  variant?: "primary" | "secondary" | "danger" | "ghost";
  size?: "sm" | "md";
  disabled?: boolean;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  type?: "button" | "submit" | "reset";
  className?: string;
  title?: string;
}

const BUTTON_VARIANTS: Record<NonNullable<ButtonProps["variant"]>, string> = {
  primary:
    "bg-[#f59e0b] text-[#0e1015] font-semibold hover:bg-[#fbbf24] active:bg-[#d97706] border border-[#f59e0b]/80 shadow-sm",
  secondary:
    "bg-[#1b1f2b] text-[#eef1f8] font-medium hover:bg-[#232838] active:bg-[#171b26] border border-[#282e3f]",
  danger:
    "bg-[#f43f5e]/15 text-[#fb7185] font-medium hover:bg-[#f43f5e]/25 active:bg-[#f43f5e]/30 border border-[#f43f5e]/40",
  ghost:
    "bg-transparent text-[#9aa4bd] font-medium hover:text-[#eef1f8] hover:bg-[#1b1f2b]/70 border border-transparent",
};

const BUTTON_SIZES: Record<NonNullable<ButtonProps["size"]>, string> = {
  sm: "h-7 px-2.5 text-[12px] gap-1.5 rounded-md",
  md: "h-8 px-3 text-[13px] gap-2 rounded-md",
};

export function Button({
  children,
  variant = "secondary",
  size = "md",
  disabled = false,
  onClick,
  type = "button",
  className = "",
  title,
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      title={title}
      className={`inline-flex items-center justify-center whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f59e0b]/60 disabled:opacity-45 disabled:pointer-events-none cursor-pointer ${BUTTON_VARIANTS[variant]} ${BUTTON_SIZES[size]} ${className}`}
    >
      {children}
    </button>
  );
}

export interface BadgeProps {
  children: React.ReactNode;
  variant?: "default" | "amber" | "emerald" | "rose" | "sky";
  className?: string;
}

const BADGE_VARIANTS: Record<NonNullable<BadgeProps["variant"]>, string> = {
  default: "bg-[#1b1f2b] text-[#b4bdd4] border-[#282e3f]",
  amber: "bg-[#f59e0b]/15 text-[#fbbf24] border-[#f59e0b]/35",
  emerald: "bg-[#10b981]/15 text-[#34d399] border-[#10b981]/35",
  rose: "bg-[#f43f5e]/15 text-[#fb7185] border-[#f43f5e]/35",
  sky: "bg-[#38bdf8]/15 text-[#7dd3fc] border-[#38bdf8]/35",
};

export function Badge({
  children,
  variant = "default",
  className = "",
}: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium leading-tight border ${BADGE_VARIANTS[variant]} ${className}`}
    >
      {children}
    </span>
  );
}

export interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  description?: string;
  disabled?: boolean;
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled = false,
}: ToggleProps) {
  return (
    <label
      className={`inline-flex items-start gap-2.5 select-none ${
        disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
      }`}
    >
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => {
          if (!disabled) {
            onChange(!checked);
          }
        }}
        className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 appearance-none items-center rounded-full p-0 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f59e0b]/60 ${
          checked
            ? "bg-[#f59e0b]"
            : "bg-[#252b3b] ring-1 ring-inset ring-[#353d52]"
        }`}
      >
        <span
          className={`pointer-events-none absolute top-0.5 left-0.5 h-4 w-4 rounded-full shadow-sm transition-transform duration-150 ${
            checked
              ? "translate-x-4 bg-white"
              : "translate-x-0 bg-[#98a2b8]"
          }`}
        />
      </button>
      {(label || description) && (
        <span className="flex flex-col">
          {label && (
            <span className="text-[13px] font-medium text-[#eef1f8] leading-snug">
              {label}
            </span>
          )}
          {description && (
            <span className="text-[12px] text-[#8b95b0] leading-snug">
              {description}
            </span>
          )}
        </span>
      )}
    </label>
  );
}

export interface PathPickerProps {
  value: string;
  onChange: (v: string) => void;
  mode: "file" | "dir";
  title?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  allowReveal?: boolean;
}

export function PathPicker({
  value,
  onChange,
  mode,
  title,
  placeholder,
  disabled = false,
  className = "",
  allowReveal = true,
}: PathPickerProps) {
  const [picking, setPicking] = useState(false);

  const handleBrowse = async () => {
    if (disabled || picking) return;
    setPicking(true);
    try {
      const dialogTitle =
        title || (mode === "dir" ? "Select Directory" : "Select File");
      const picked =
        mode === "dir"
          ? await SystemService.PickDirectory(dialogTitle, value)
          : await SystemService.PickFile(dialogTitle, value);
      if (picked && picked.trim() !== "") {
        onChange(picked);
      }
    } catch {
      // User cancelled or dialog unavailable
    } finally {
      setPicking(false);
    }
  };

  const handleReveal = async () => {
    const trimmed = value.trim();
    if (!trimmed || disabled) return;
    try {
      await SystemService.RevealInFileManager(trimmed);
    } catch {
      // Ignore if path cannot be revealed directly from picker icon
    }
  };

  return (
    <div className={`flex items-center gap-1.5 ${className}`}>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        spellCheck={false}
        className="font-mono-code h-8 flex-1 min-w-0 rounded-md border border-[#282e3f] bg-[#0e1015] px-2.5 text-[12px] text-[#eef1f8] placeholder:text-[#5c657e] focus:border-[#f59e0b]/70 focus:outline-none disabled:opacity-50"
      />
      <Button
        variant="secondary"
        size="md"
        disabled={disabled || picking}
        onClick={handleBrowse}
        title={mode === "dir" ? "Browse for folder" : "Browse for file"}
      >
        {mode === "dir" ? (
          <FolderOpen className="h-3.5 w-3.5 text-[#f59e0b]" />
        ) : (
          <FileSearch className="h-3.5 w-3.5 text-[#f59e0b]" />
        )}
        <span>Browse</span>
      </Button>
      {allowReveal && (
        <Button
          variant="ghost"
          size="md"
          disabled={disabled || value.trim() === ""}
          onClick={handleReveal}
          title="Reveal in File Manager"
          className="px-2 border border-[#282e3f] bg-[#141720]"
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </Button>
      )}
    </div>
  );
}

export interface SectionHeaderProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}

export function SectionHeader({
  title,
  subtitle,
  actions,
}: SectionHeaderProps) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#282e3f]">
      <div>
        <h2 className="text-[15px] font-semibold tracking-tight text-[#eef1f8]">
          {title}
        </h2>
        {subtitle && (
          <p className="mt-0.5 text-[12px] text-[#8b95b0]">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export interface EmptyStateProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[#282e3f] bg-[#141720]/70 px-6 py-10 text-center">
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg border border-[#282e3f] bg-[#1b1f2b] text-[#f59e0b]">
        {icon}
      </div>
      <h3 className="text-[14px] font-semibold text-[#eef1f8]">{title}</h3>
      <p className="mt-1 max-w-md text-[12px] text-[#8b95b0] leading-relaxed">
        {description}
      </p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
