import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Capacitor } from "@capacitor/core";
import { StatusBar, Style } from "@capacitor/status-bar";
import {
  Bell,
  Building2,
  ChevronRight,
  ClipboardList,
  FileBarChart2,
  LayoutDashboard,
  LogOut,
  MoreHorizontal,
  Moon,
  Plus,
  ReceiptText,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sun,
  UserRound,
  Users,
  Wrench
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Avatar } from "../../components/ui/avatar.js";
import { Button } from "../../components/ui/button.js";
import { useToast } from "../../components/ui/toast.js";
import type { CmpRole, CmpUser } from "../../services/cmp-api.js";
import { signOut } from "../../services/cmp-api.js";

const allRoles: CmpRole[] = ["ADMIN", "CLIENT", "MANAGER", "WORKER", "FIELD_WORKER"];
type Theme = "dark" | "light";

function initialTheme(): Theme {
  const savedTheme = window.localStorage.getItem("cmp-theme");
  if (savedTheme === "dark" || savedTheme === "light") return savedTheme;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

interface NavigationItem {
  label: string;
  superAdminLabel?: string;
  path: string;
  icon: LucideIcon;
  permission?: string;
  roles: CmpRole[];
  bottomRoles: CmpRole[];
  superAdminOnly?: boolean;
  hideForSuperAdmin?: boolean;
}

const navigationItems: NavigationItem[] = [
  { label: "Dashboard", superAdminLabel: "Organization overview", path: "/dashboard", icon: LayoutDashboard, permission: "DASHBOARD:VIEW", roles: allRoles, bottomRoles: allRoles },
  { label: "My Complaints", path: "/complaints", icon: ClipboardList, permission: "COMPLAINTS:VIEW", roles: ["ADMIN", "MANAGER", "CLIENT"], bottomRoles: ["ADMIN", "MANAGER", "CLIENT"], hideForSuperAdmin: true },
  { label: "Submit Complaint", path: "/complaints/new", icon: Plus, permission: "COMPLAINTS:CREATE", roles: ["CLIENT"], bottomRoles: ["CLIENT"] },
  { label: "Employees", superAdminLabel: "Users", path: "/employees", icon: Users, permission: "EMPLOYEES:VIEW", roles: ["ADMIN"], bottomRoles: ["ADMIN"] },
  { label: "Assign Workers", path: "/task-assignments", icon: Wrench, permission: "ASSIGNMENTS:VIEW", roles: ["MANAGER"], bottomRoles: ["MANAGER"] },
  { label: "Billing", path: "/billing", icon: ReceiptText, permission: "BILLING:VIEW", roles: ["ADMIN"], bottomRoles: ["ADMIN"], hideForSuperAdmin: true },
  { label: "Billing approvals", path: "/maintenance-bills", icon: ReceiptText, permission: "BILLING:VIEW", roles: ["MANAGER"], bottomRoles: ["MANAGER"] },
  { label: "My Bills", path: "/my-invoices", icon: ReceiptText, permission: "BILLING:VIEW", roles: ["CLIENT"], bottomRoles: ["CLIENT"] },
  { label: "Reports", path: "/reports", icon: FileBarChart2, permission: "REPORTS:VIEW", roles: ["ADMIN"], bottomRoles: [], hideForSuperAdmin: true },
  { label: "Settings", path: "/settings", icon: Settings, permission: "ORGANIZATION_SETTINGS:MANAGE", roles: ["ADMIN"], bottomRoles: [] },
  { label: "System management", superAdminLabel: "System access", path: "/access-control", icon: ShieldCheck, permission: "ACCESS_CONTROL:MANAGE", roles: ["ADMIN"], bottomRoles: [], superAdminOnly: true },
  { label: "My Tasks", path: "/tasks", icon: Wrench, permission: "MAINTENANCE_TASKS:VIEW", roles: ["WORKER", "FIELD_WORKER"], bottomRoles: ["WORKER", "FIELD_WORKER"] },
  { label: "Report Violation", path: "/violations/report", icon: ShieldAlert, permission: "VIOLATIONS:CREATE", roles: ["FIELD_WORKER"], bottomRoles: ["FIELD_WORKER"] },
  { label: "My Reports", path: "/violations/reported", icon: ClipboardList, permission: "VIOLATIONS:VIEW", roles: ["FIELD_WORKER"], bottomRoles: [] },
  { label: "Notifications", path: "/notifications", icon: Bell, permission: "NOTIFICATIONS:VIEW", roles: ["CLIENT", "WORKER", "FIELD_WORKER"], bottomRoles: [] },
  { label: "My Profile", path: "/profile", icon: UserRound, roles: allRoles, bottomRoles: [] }
];

function pathIsActive(pathname: string, path: string): boolean {
  return pathname === path || pathname.startsWith(`${path}/`);
}

function roleHome(_role: CmpUser["role"]): string {
  return "/dashboard";
}

export function AuthenticatedLayout({ user }: { user: CmpUser }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const [moreOpen, setMoreOpen] = useState(false);
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const logout = useMutation({
    mutationFn: signOut,
    onSuccess: () => {
      toast({ tone: "success", title: "Signed out" });
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== "auth" });
      queryClient.setQueryData(["auth", "me"], null);
      navigate("/login", { replace: true });
    }
  });
  const roleLabel = user.isOriginalSuperAdmin
    ? "Super Admin"
    : user.role === "ADMIN"
      ? "Administrator"
    : user.role === "CLIENT"
      ? "Resident"
      : user.role === "MANAGER"
        ? "Community manager"
        : user.role === "FIELD_WORKER"
          ? "Field worker"
          : "Worker";
  const navItems = navigationItems
    .filter(({ roles, permission, superAdminOnly, hideForSuperAdmin }) =>
      roles.includes(user.role) &&
      (!permission || user.permissions?.includes(permission) === true) &&
      (!superAdminOnly || user.isOriginalSuperAdmin) &&
      (!hideForSuperAdmin || !user.isOriginalSuperAdmin)
    )
    .map((item) => ({
      ...item,
      label: user.isOriginalSuperAdmin ? item.superAdminLabel ?? item.label : item.label
    }));
  const sidebarItems = navItems.filter((item) => item.path !== "/notifications" && item.path !== "/profile");
  const primaryItems = navItems.filter(({ bottomRoles }) => bottomRoles.includes(user.role));
  const moreItems = navItems.filter(({ bottomRoles, path }) =>
    !bottomRoles.includes(user.role) && path !== "/notifications"
  );
  const canViewNotifications = navItems.some(({ path }) => path === "/notifications");
  const activePrimaryItem = [...primaryItems]
    .sort((left, right) => right.path.length - left.path.length)
    .find(({ path }) => pathIsActive(location.pathname, path));
  const activeMoreItem = [...moreItems]
    .sort((left, right) => right.path.length - left.path.length)
    .find(({ path }) => pathIsActive(location.pathname, path));
  const currentNavItem = [...navItems]
    .sort((left, right) => right.path.length - left.path.length)
    .find((item) => pathIsActive(location.pathname, item.path));
  const currentRouteItem = [...navigationItems]
    .sort((left, right) => right.path.length - left.path.length)
    .find((item) => pathIsActive(location.pathname, item.path));
  const lacksRoutePermission = Boolean(
    currentRouteItem?.permission && !user.permissions?.includes(currentRouteItem.permission)
  );

  useEffect(() => {
    setMoreOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    window.localStorage.setItem("cmp-theme", theme);
    document.querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", theme === "dark" ? "#171918" : "#F4F2ED");
    if (Capacitor.isNativePlatform()) {
      void StatusBar.setStyle({ style: theme === "dark" ? Style.Light : Style.Dark }).catch(() => undefined);
      void StatusBar.setBackgroundColor({ color: theme === "dark" ? "#171918" : "#F4F2ED" }).catch(() => undefined);
    }
  }, [theme]);

  useEffect(() => {
    if (!moreOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMoreOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [moreOpen]);

  return (
    <div className="cmp-shell">
      <aside aria-label="Main navigation" className="cmp-sidebar">
        <Link aria-label="Community Maintenance Portal home" className="cmp-brand" to={roleHome(user.role)}>
          <span className="cmp-brand-mark"><Building2 size={20} /></span>
          <span className="cmp-brand-copy">
            <span className="cmp-brand-name">Community</span>
            <span className="cmp-brand-caption">MAINTENANCE PORTAL</span>
          </span>
        </Link>
        <nav aria-label="Main pages" className="cmp-sidebar-navigation">
          <div className="cmp-nav">
            {sidebarItems.map(({ label, path, icon: Icon }) => (
              <NavLink
                className={`cmp-nav-item${currentNavItem?.path === path ? " is-active" : ""}`}
                key={path}
                title={label}
                to={path}
              >
                <Icon aria-hidden="true" size={17} strokeWidth={1.8} />
                <span>{label}</span>
              </NavLink>
            ))}
          </div>
        </nav>
        <div className="cmp-sidebar-bottom">
          <div className="cmp-profile">
            <Avatar initials={user.displayName.split(/\s+/).map((part) => part[0]).slice(0, 2).join("")} />
            <div className="cmp-profile-copy">
              <strong>{user.displayName}</strong>
              <span>{roleLabel}</span>
            </div>
          </div>
        </div>
      </aside>
      <main className="cmp-main">
        <header className="cmp-topbar cmp-feature-topbar">
          <div className="cmp-topbar-branding">
            <Link aria-label="Community Maintenance Portal home" className="cmp-topbar-brand" to={roleHome(user.role)}>
              <span className="cmp-brand-mark"><Building2 size={18} /></span>
              <span className="cmp-topbar-brand-copy">
                <strong>Community Maintenance Portal</strong>
                <span>Sargodha Enclave</span>
              </span>
            </Link>
            <span className="cmp-topbar-page">
              <ChevronRight aria-hidden="true" size={13} />
              <span>{currentNavItem?.label ?? "Community"}</span>
            </span>
          </div>
          <div className="cmp-topbar-actions">
            <Button
              aria-label={theme === "dark" ? "Dark mode is on. Switch to light mode." : "Light mode is on. Switch to dark mode."}
              aria-pressed={theme === "dark"}
              className="cmp-icon-button cmp-theme-toggle"
              onClick={() => setTheme((current) => current === "dark" ? "light" : "dark")}
              size="icon"
              title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              variant="outline"
            >
              {theme === "dark" ? <Moon aria-hidden="true" size={17} /> : <Sun aria-hidden="true" size={17} />}
            </Button>
            {canViewNotifications ? (
              <NavLink
                aria-label="Notifications"
                className={({ isActive }) => `cmp-icon-button cmp-notifications-link${isActive ? " is-active" : ""}`}
                to="/notifications"
              >
                <Bell aria-hidden="true" size={18} />
              </NavLink>
            ) : null}
            <Link aria-label="Open my profile" className="cmp-header-user" title={user.displayName} to="/profile">
              <span className="cmp-feature-user">{user.displayName}</span>
              <Avatar initials={user.displayName.split(/\s+/).map((part) => part[0]).slice(0, 2).join("")} />
            </Link>
            <Button
              aria-label="Sign out"
              className="cmp-logout-button"
              disabled={logout.isPending}
              onClick={() => logout.mutate()}
              size="sm"
              variant="outline"
            >
              <LogOut size={14} />
              <span>Sign out</span>
            </Button>
          </div>
        </header>
        <div className="cmp-content">
          {lacksRoutePermission ? (
            <section aria-labelledby="cmp-unauthorized-title" className="cmp-unauthorized" role="alert">
              <h1 id="cmp-unauthorized-title">Unauthorized access</h1>
              <p>Your account does not have permission to open this screen.</p>
              <Link to="/dashboard">Return to dashboard</Link>
            </section>
          ) : <Outlet />}
        </div>
      </main>
      <nav aria-label="Main navigation" className="cmp-mobile-nav">
        {primaryItems.map(({ label, path, icon: Icon }) => (
          <NavLink
            aria-label={label}
            className={`cmp-mobile-nav-item${activePrimaryItem?.path === path ? " is-active" : ""}`}
            key={path}
            to={path}
          >
            <Icon aria-hidden="true" size={20} strokeWidth={1.9} />
            <span>{label}</span>
          </NavLink>
        ))}
        <button
          aria-controls="cmp-more-menu"
          aria-expanded={moreOpen}
          aria-label="More navigation options"
          className={`cmp-mobile-nav-item${moreOpen || (!activePrimaryItem && activeMoreItem) ? " is-active" : ""}`}
          onClick={() => setMoreOpen((open) => !open)}
          type="button"
        >
          <MoreHorizontal aria-hidden="true" size={20} strokeWidth={1.9} />
          <span>More</span>
        </button>
      </nav>
      {moreOpen ? (
        <div className="cmp-more-menu" id="cmp-more-menu">
          <div className="cmp-more-menu-heading">
            <strong>More options</strong>
            <span>{roleLabel}</span>
          </div>
          {moreItems.map(({ label, path, icon: Icon }) => (
            <NavLink
              className={`cmp-more-menu-item${activeMoreItem?.path === path ? " is-active" : ""}`}
              key={path}
              onClick={() => setMoreOpen(false)}
              to={path}
            >
              <Icon aria-hidden="true" size={18} />
              <span>{label}</span>
            </NavLink>
          ))}
          <button
            className="cmp-more-menu-item cmp-more-signout"
            disabled={logout.isPending}
            onClick={() => logout.mutate()}
            type="button"
          >
            <LogOut aria-hidden="true" size={18} />
            <span>Sign out</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
