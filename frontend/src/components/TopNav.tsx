import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Cpu,
  CaretDown,
  GearSix,
  FolderSimple,
  Plus,
  FileText,
  ChatCircleText,
  Sliders,
  ShieldCheck,
  UserCircle,
  Check,
  Sun,
  Moon,
  Desktop,
  SunHorizon,
} from '@phosphor-icons/react';
import type { ModelEndpoint, Project } from '../types';
import { THEME_OPTIONS, type ResolvedTheme, type ThemePreference } from '../theme';

export type UserRole = 'member' | 'director' | 'admin';

export interface UserProfile {
  name: string;
  department: string;
  role: UserRole;
  roleLabel: string;
}

export const ROLE_PROFILES: Record<UserRole, UserProfile> = {
  member: { name: '张伟', department: '展陈设计组', role: 'member', roleLabel: '普通同事' },
  director: { name: '林晨', department: '展陈设计中心', role: 'director', roleLabel: '设计总监' },
  admin: { name: '陈明', department: '平台运维与研发', role: 'admin', roleLabel: '系统管理员' },
};

interface Props {
  activeView: 'templates' | 'canvas' | 'settings';
  onChangeView: (v: 'templates' | 'canvas' | 'settings') => void;
  projects: Project[];
  currentProjectId: string | null;
  onSelectProject: (id: string) => void;
  onNewProject: () => void;
  models: ModelEndpoint[];
  selectedModelId: string | null;
  onSelectModel: (id: string | null) => void;
  isLiveMode: boolean;
  userRole: UserRole;
  onSwitchRole: (role: UserRole) => void;
  themePreference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  onChangeTheme: (pref: ThemePreference) => void;
  onOpenSettingsTab: (tab: 'models' | 'runninghub') => void;
  onOpenTemplateRequest: () => void;
  onOpenFeedback: () => void;
}

function renderThemeIcon(pref: ThemePreference, resolved: ResolvedTheme, size = 14) {
  if (pref === 'sun') return <SunHorizon size={size} weight="regular" />;
  if (pref === 'system') return <Desktop size={size} weight="regular" />;
  return resolved === 'dark' ? <Moon size={size} weight="regular" /> : <Sun size={size} weight="regular" />;
}

export const TopNav: React.FC<Props> = ({
  activeView,
  onChangeView,
  projects,
  currentProjectId,
  onSelectProject,
  onNewProject,
  models,
  selectedModelId,
  onSelectModel,
  isLiveMode,
  userRole,
  onSwitchRole,
  themePreference,
  resolvedTheme,
  onChangeTheme,
  onOpenSettingsTab,
  onOpenTemplateRequest,
  onOpenFeedback,
}) => {
  const [openMenu, setOpenMenu] = useState<'model' | 'project' | 'theme' | 'user' | null>(null);
  const navRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) setOpenMenu(null);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const currentProject = projects.find((p) => p.id === currentProjectId);
  const selectedModel = selectedModelId ? models.find((m) => m.id === selectedModelId) : null;
  const profile = ROLE_PROFILES[userRole];

  return (
    <header
      ref={navRef}
      className="h-[56px] flex-shrink-0 bg-white dark:bg-[#161618] hairline-b px-5 flex items-center justify-between gap-4 z-40 transition-colors"
    >
      {/* Left: Brand + Subtitle */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          onClick={() => onChangeView('templates')}
          className="flex items-center gap-2.5 text-left group"
        >
          <div className="w-8 h-8 rounded-lg bg-[#141414] dark:bg-[#F4F4F5] flex items-center justify-center flex-shrink-0 group-hover:opacity-90 transition">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
              <path
                d="M4 18L10.5 6.5L15.5 14.5L18.5 10.5L21 18H4Z"
                className="fill-white dark:fill-[#141414]"
              />
              <circle cx="18.5" cy="6.5" r="2.1" fill="#217EE8" />
            </svg>
          </div>
          <div className="min-w-0">
            <div className="text-[14px] font-semibold tracking-[-0.015em] text-[#141414] dark:text-[#F4F4F5] leading-tight truncate">
              AIGC 内部生产平台（图像）
            </div>
            <div className="text-[10.5px] text-[#8A8A8E] dark:text-[#71717A] leading-tight mt-0.5 truncate">
              展陈与视觉设计工作台 · AIGC-Design-Canvas
            </div>
          </div>
        </button>
      </div>

      {/* Center: Clean Pill Mode Switch — 创作 / 画布 */}
      <div className="flex items-center bg-[#F4F4F5] dark:bg-[#222226] p-1 rounded-full">
        <button
          onClick={() => onChangeView('templates')}
          className={`px-6 py-1.5 rounded-full text-[12.5px] font-medium transition-all ${
            activeView === 'templates'
              ? 'bg-[#141414] text-white dark:bg-[#F4F4F5] dark:text-[#141414] shadow-sm'
              : 'text-[#525252] dark:text-[#A1A1AA] hover:text-[#141414] dark:hover:text-white'
          }`}
        >
          创作
        </button>
        <button
          onClick={() => onChangeView('canvas')}
          className={`px-6 py-1.5 rounded-full text-[12.5px] font-medium transition-all ${
            activeView === 'canvas'
              ? 'bg-[#141414] text-white dark:bg-[#F4F4F5] dark:text-[#141414] shadow-sm'
              : 'text-[#525252] dark:text-[#A1A1AA] hover:text-[#141414] dark:hover:text-white'
          }`}
        >
          画布
        </button>
      </div>

      {/* Right: Model Router + Project + Theme Switcher + Enterprise User Menu */}
      <div className="flex items-center gap-2">
        {/* Global Model Router Selector */}
        <div className="relative">
          <button
            onClick={() => setOpenMenu(openMenu === 'model' ? null : 'model')}
            className="h-8 px-3 rounded-full hairline bg-white dark:bg-[#1E1E22] hover:bg-[#F6F6F7] dark:hover:bg-[#27272A] text-xs font-medium text-[#141414] dark:text-[#F4F4F5] flex items-center gap-1.5 transition"
          >
            <span className={`w-1.5 h-1.5 rounded-full ${isLiveMode ? 'bg-[#217EE8]' : 'bg-[#A1A1AA]'}`} />
            <Cpu size={14} weight="regular" className="text-[#525252] dark:text-[#A1A1AA]" />
            <span className="max-w-[110px] truncate">{selectedModel ? selectedModel.name : '自动路由'}</span>
            <CaretDown size={11} className="text-[#8A8A8E]" />
          </button>

          <AnimatePresence>
            {openMenu === 'model' && (
              <DropdownPanel className="w-60 right-0">
                <div className="px-2.5 py-1.5 text-[11px] font-medium text-[#8A8A8E]">模型路由器（Model Router）</div>
                <button
                  onClick={() => {
                    onSelectModel(null);
                    setOpenMenu(null);
                  }}
                  className={`w-full text-left px-2.5 py-2 rounded-xl text-xs flex items-center justify-between transition ${
                    selectedModelId === null
                      ? 'bg-[#EFF6FF] dark:bg-[#217EE8]/15 text-[#175ED9] dark:text-[#60A5FA] font-medium'
                      : 'text-[#141414] dark:text-[#F4F4F5] hover:bg-[#F6F6F7] dark:hover:bg-[#27272A]'
                  }`}
                >
                  <span>按场景自动路由</span>
                  {selectedModelId === null && <Check size={13} weight="bold" />}
                </button>
                {models.filter((m) => m.enabled).map((m) => (
                  <button
                    key={m.id}
                    onClick={() => {
                      onSelectModel(m.id);
                      setOpenMenu(null);
                    }}
                    className={`w-full text-left px-2.5 py-2 rounded-xl text-xs flex items-center justify-between transition ${
                      selectedModelId === m.id
                        ? 'bg-[#EFF6FF] dark:bg-[#217EE8]/15 text-[#175ED9] dark:text-[#60A5FA] font-medium'
                        : 'text-[#141414] dark:text-[#F4F4F5] hover:bg-[#F6F6F7] dark:hover:bg-[#27272A]'
                    }`}
                  >
                    <span>{m.name}</span>
                    <span className="text-[10.5px] text-[#8A8A8E]">{m.is_configured ? '已配置' : 'Mock'}</span>
                  </button>
                ))}
              </DropdownPanel>
            )}
          </AnimatePresence>
        </div>

        {/* Project Switcher */}
        <div className="relative">
          <button
            onClick={() => setOpenMenu(openMenu === 'project' ? null : 'project')}
            className="h-8 px-3 rounded-full hairline bg-white dark:bg-[#1E1E22] hover:bg-[#F6F6F7] dark:hover:bg-[#27272A] text-xs font-medium text-[#141414] dark:text-[#F4F4F5] flex items-center gap-1.5 transition"
          >
            <FolderSimple size={14} weight="regular" className="text-[#525252] dark:text-[#A1A1AA]" />
            <span className="max-w-[120px] truncate">{currentProject?.name || '选择项目'}</span>
            <CaretDown size={11} className="text-[#8A8A8E]" />
          </button>

          <AnimatePresence>
            {openMenu === 'project' && (
              <DropdownPanel className="w-64 right-0">
                <div className="px-2.5 py-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#8A8A8E]">我的项目</span>
                  <button
                    onClick={() => {
                      setOpenMenu(null);
                      onNewProject();
                    }}
                    className="text-[11px] font-medium text-[#217EE8] hover:underline flex items-center gap-0.5"
                  >
                    <Plus size={11} weight="bold" /> 新建
                  </button>
                </div>
                <div className="max-h-56 overflow-y-auto space-y-0.5">
                  {projects.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => {
                        onSelectProject(p.id);
                        setOpenMenu(null);
                      }}
                      className={`w-full text-left px-2.5 py-2 rounded-xl text-xs flex items-center justify-between transition ${
                        p.id === currentProjectId
                          ? 'bg-[#F4F4F5] dark:bg-[#27272A] font-medium text-[#141414] dark:text-[#F4F4F5]'
                          : 'text-[#525252] dark:text-[#A1A1AA] hover:bg-[#F6F6F7] dark:hover:bg-[#27272A]'
                      }`}
                    >
                      <span className="truncate pr-2">{p.name}</span>
                      <span className="text-[10.5px] text-[#A1A1AA] flex-shrink-0">{p.image_count} 图</span>
                    </button>
                  ))}
                </div>
              </DropdownPanel>
            )}
          </AnimatePresence>
        </div>

        {/* Theme Switcher (浅色 / 深色 / 跟随系统 / 日出日落) */}
        <div className="relative">
          <button
            onClick={() => setOpenMenu(openMenu === 'theme' ? null : 'theme')}
            title={`外观主题：${THEME_OPTIONS.find((t) => t.key === themePreference)?.label}`}
            className="w-8 h-8 rounded-full hairline bg-white dark:bg-[#1E1E22] hover:bg-[#F6F6F7] dark:hover:bg-[#27272A] text-[#525252] dark:text-[#D4D4D8] flex items-center justify-center transition"
          >
            {renderThemeIcon(themePreference, resolvedTheme, 15)}
          </button>

          <AnimatePresence>
            {openMenu === 'theme' && (
              <DropdownPanel className="w-56 right-0">
                <div className="px-2.5 py-1.5 text-[11px] font-medium text-[#8A8A8E]">界面外观</div>
                {THEME_OPTIONS.map((opt) => {
                  const active = themePreference === opt.key;
                  return (
                    <button
                      key={opt.key}
                      onClick={() => {
                        onChangeTheme(opt.key);
                        setOpenMenu(null);
                      }}
                      className={`w-full text-left px-2.5 py-2 rounded-xl text-xs flex items-center justify-between gap-2 transition ${
                        active
                          ? 'bg-[#F4F4F5] dark:bg-[#27272A] text-[#141414] dark:text-white font-medium'
                          : 'text-[#525252] dark:text-[#A1A1AA] hover:bg-[#F6F6F7] dark:hover:bg-[#27272A]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={active ? 'text-[#217EE8]' : 'text-[#8A8A8E]'}>
                          {opt.key === 'light' ? (
                            <Sun size={14} />
                          ) : opt.key === 'dark' ? (
                            <Moon size={14} />
                          ) : opt.key === 'system' ? (
                            <Desktop size={14} />
                          ) : (
                            <SunHorizon size={14} />
                          )}
                        </span>
                        <div className="min-w-0">
                          <div className="leading-tight">{opt.label}</div>
                          <div className="text-[10px] text-[#8A8A8E] truncate mt-0.5">{opt.desc}</div>
                        </div>
                      </div>
                      {active && <Check size={13} weight="bold" className="text-[#217EE8] flex-shrink-0" />}
                    </button>
                  );
                })}
              </DropdownPanel>
            )}
          </AnimatePresence>
        </div>

        {/* Enterprise User Profile & Role-Based Menu */}
        <div className="relative">
          <button
            onClick={() => setOpenMenu(openMenu === 'user' ? null : 'user')}
            className="h-8 pl-1.5 pr-3 rounded-full hairline bg-white dark:bg-[#1E1E22] hover:bg-[#F6F6F7] dark:hover:bg-[#27272A] flex items-center gap-2 transition"
          >
            <div className="w-5 h-5 rounded-full bg-[#141414] dark:bg-[#F4F4F5] text-white dark:text-[#141414] text-[10px] font-medium flex items-center justify-center">
              {profile.name.slice(0, 1)}
            </div>
            <span className="text-xs font-medium text-[#141414] dark:text-[#F4F4F5] hidden md:inline">
              {profile.department} · {profile.name}
            </span>
            <CaretDown size={11} className="text-[#8A8A8E]" />
          </button>

          <AnimatePresence>
            {openMenu === 'user' && (
              <DropdownPanel className="w-64 right-0 p-2 space-y-1">
                {/* Identity header */}
                <div className="px-2.5 py-2 rounded-xl bg-[#F6F6F7] dark:bg-[#222226]">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#141414] dark:text-[#F4F4F5]">{profile.name}</span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-white dark:bg-[#18181B] text-[#525252] dark:text-[#A1A1AA] font-medium hairline">
                      {profile.roleLabel}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#8A8A8E] mt-0.5">{profile.department}</div>
                </div>

                {/* Common Menu Items */}
                <MenuItem
                  icon={<FileText size={15} />}
                  label="模板申请记录"
                  onClick={() => {
                    setOpenMenu(null);
                    onOpenTemplateRequest();
                  }}
                />
                <MenuItem
                  icon={<ChatCircleText size={15} />}
                  label="使用反馈与建议"
                  onClick={() => {
                    setOpenMenu(null);
                    onOpenFeedback();
                  }}
                />

                {/* Director & Admin: Template Management */}
                {(userRole === 'director' || userRole === 'admin') && (
                  <>
                    <div className="h-px bg-black/[0.06] dark:bg-white/[0.08] my-1" />
                    <MenuItem
                      icon={<Sliders size={15} />}
                      label="模板管理（工作流绑定）"
                      accent
                      onClick={() => {
                        setOpenMenu(null);
                        onOpenSettingsTab('runninghub');
                      }}
                    />
                  </>
                )}

                {/* Admin Only: Backend Model Router Management */}
                {userRole === 'admin' && (
                  <MenuItem
                    icon={<ShieldCheck size={15} />}
                    label="后台管理（模型路由与 API）"
                    accent
                    onClick={() => {
                      setOpenMenu(null);
                      onOpenSettingsTab('models');
                    }}
                  />
                )}

                {userRole === 'member' && (
                  <MenuItem
                    icon={<GearSix size={15} />}
                    label="偏好与运行模式设置"
                    onClick={() => {
                      setOpenMenu(null);
                      onOpenSettingsTab('models');
                    }}
                  />
                )}

                {/* Role Switcher */}
                <div className="pt-2 mt-1 hairline-t px-2">
                  <div className="text-[10.5px] text-[#8A8A8E] mb-1.5 flex items-center gap-1">
                    <UserCircle size={12} /> 演示视角切换
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(['member', 'director', 'admin'] as UserRole[]).map((r) => (
                      <button
                        key={r}
                        onClick={() => onSwitchRole(r)}
                        className={`py-1 rounded-lg text-[11px] font-medium transition ${
                          userRole === r
                            ? 'bg-[#141414] text-white dark:bg-[#F4F4F5] dark:text-[#141414]'
                            : 'bg-[#F6F6F7] dark:bg-[#222226] text-[#525252] dark:text-[#A1A1AA] hover:bg-[#EFEFF2] dark:hover:bg-[#2C2C32]'
                        }`}
                      >
                        {ROLE_PROFILES[r].roleLabel.replace('普通', '').replace('设计', '').replace('系统', '')}
                      </button>
                    ))}
                  </div>
                </div>
              </DropdownPanel>
            )}
          </AnimatePresence>
        </div>
      </div>
    </header>
  );
};

const DropdownPanel: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
  <motion.div
    initial={{ opacity: 0, y: 6, scale: 0.97 }}
    animate={{ opacity: 1, y: 0, scale: 1 }}
    exit={{ opacity: 0, y: 6, scale: 0.97 }}
    transition={{ duration: 0.13 }}
    className={`absolute top-full mt-2 bg-white dark:bg-[#1C1C20] rounded-2xl shadow-float p-1.5 z-50 ${className}`}
  >
    {children}
  </motion.div>
);

const MenuItem: React.FC<{ icon: React.ReactNode; label: string; accent?: boolean; onClick: () => void }> = ({
  icon,
  label,
  accent,
  onClick,
}) => (
  <button
    onClick={onClick}
    className={`w-full text-left px-2.5 py-2 rounded-xl text-xs flex items-center gap-2 transition ${
      accent
        ? 'text-[#175ED9] dark:text-[#60A5FA] hover:bg-[#EFF6FF] dark:hover:bg-[#217EE8]/15 font-medium'
        : 'text-[#141414] dark:text-[#F4F4F5] hover:bg-[#F6F6F7] dark:hover:bg-[#27272A]'
    }`}
  >
    <span className={accent ? 'text-[#217EE8]' : 'text-[#71717A] dark:text-[#A1A1AA]'}>{icon}</span>
    <span>{label}</span>
  </button>
);
