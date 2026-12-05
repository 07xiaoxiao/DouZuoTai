import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { getUiLanguage, setUiLanguage, type Language } from './locale';

export type { Language } from './locale';

const chinese: Record<string, string> = {
  "Apps": "应用", "Auth": "认证", "Charts": "图表", "Dashboard": "仪表盘", "FORM ELEMENTS": "表单元素",
  "Home": "首页", "Icons": "图标", "Pages": "页面", "TABLES": "数据表格", "UI ELEMENTS": "界面元素", "Widgets": "组件",
  "Modern": "数据概览", "SaaS + AI Dashboard": "SaaS 与 AI 仪表盘", "Analytics": "数据分析", "Ecommerce": "电商", "Health ": "健康数据",
  "Blog Listing": "博客列表", "Blog Create": "新建博客", "Blog Detail": "博客详情", "Blog Edit": "编辑博客", "Manage Blog": "博客管理",
  "Notes": "笔记", "Tickets": "工单", "Calendar": "日历", "Chat": "聊天", "Contacts": "联系人", "Email": "邮件", "Kanban": "看板",
  "User Profile": "个人资料", "Profile": "个人资料", "Gallery": "图库", "Followers": "关注者", "Friends": "好友",
  "Login": "登录", "Register": "注册", "Forgot Password": "忘记密码", "Two Steps": "两步验证", "Maintenance": "系统维护",
  "ShadCn": "Shadcn", "Shadcn Charts": "Shadcn 图表", "Shadcn Forms": "Shadcn 表单", "Shadcn Tables": "Shadcn 表格",
  "Accordion": "折叠面板", "Avatar": "头像", "Badge": "徽标", "Button": "按钮", "Card": "卡片", "Cards": "卡片", "Checkbox": "复选框", "Datepicker": "日期选择", "Input": "输入框", "Radio": "单选框", "Radio Group": "单选组", "Select": "选择器", "Switch": "开关", "Tab": "标签页", "Textarea": "多行输入", "Tooltip": "提示框",
  "Form": "表单", "Form Examples": "表单示例", "Form layouts": "表单布局", "Forms Layouts": "表单布局", "Form Validation": "表单校验", "Form Wizard": "分步表单", "Repeater Forms": "重复表单",
  "Table": "表格", "Basic Table": "基础表格", "Checkbox Table": "复选表格", "Column Visibility": "列显隐", "Dense": "紧凑表格", "Editable": "可编辑表格", "Expanding": "可展开表格", "Filtering": "筛选", "Pagination": "分页", "Row Selection": "行选择", "Sorting": "排序", "Sticky": "固定表格", "Striped Row Table": "斑马纹表格", "Tanstack / React Table": "TanStack / React 表格",
  "ApexCharts": "Apex 图表", "Line Chart": "折线图", "Area Chart": "面积图", "Bar": "柱状图", "Doughnut & Pie": "环形与饼图", "Radar": "雷达图", "Radialbar & Radar": "径向与雷达图", "Radialbar": "径向图", "Candlestick": "蜡烛图", "Gradient Chart": "渐变图",
  "Search....": "搜索菜单…", "No Components Found!": "未找到匹配菜单", "Notifications": "通知", "new": "条新通知", "See All Notifications": "查看全部通知", "Invoice": "账单", "Subscription": "订阅", "Account Settings": "账户设置", "Log Out": "退出登录",
  "New users": "新增用户", "See Statistics": "查看统计", "Sales Overview": "销售概览", "Total Sales": "销售总额", "vs last month": "较上月", "Last 30 Days": "最近 30 天", "Last 7 Days": "最近 7 天", "Last 90 Days": "最近 90 天", "New User": "新增用户", "Existing User": "老用户", "Projects & Orders": "项目与订单", "Project": "项目", "Item": "项目项",
  "Good Morning": "早上好", "Good Afternoon": "下午好", "Good Evening": "晚上好", "Good Night": "晚安", "Stay informed with today’s analytics": "掌握今日数据动态", "Monthly": "按月", "Yearly": "按年", "Export": "导出", "Total Assets": "资产总览", "Employees": "员工", "Projects": "项目", "Clients": "客户", "Events": "事件", "Weekly sales": "每周销售额", "Purchase Orders": "采购订单", "Update": "更新", "Sales revenue increased": "销售收入在一周内增长", "in 1 week": "", "Status": "状态", "Price": "金额", "Deadline": "截止日期", "Processing": "处理中", "Delayed": "已延期", "Delivered": "已完成", "Cancelled": "已取消", "More options": "更多操作",
};

type LanguageContextValue = { language: Language; setLanguage: (language: Language) => void; t: (text: string) => string };
const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setCurrentLanguage] = useState<Language>(getUiLanguage);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  function setLanguage(next: Language) {
    setUiLanguage(next);
    setCurrentLanguage(next);
  }
  const t = (text: string) => language === "zh-CN" ? (chinese[text] ?? text) : text;
  return <LanguageContext.Provider value={{ language, setLanguage, t }}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) throw new Error("useLanguage must be used within a LanguageProvider");
  return context;
}
