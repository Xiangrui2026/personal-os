import { Component, type ReactNode } from "react";

// react-markdown also uses Object.hasOwn, so install the missing built-in once
// before the workbench or the lazy Markdown chunk can call it.
if (typeof Object.hasOwn !== "function") {
  Object.defineProperty(Object, "hasOwn", {
    value: (value: object, key: PropertyKey) =>
      Object.prototype.hasOwnProperty.call(value, key),
    writable: true,
    configurable: true,
  });
}

export class StartupBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="loading" data-os-ready="error" role="alert">
        <img src="/logo.svg" width="42" height="42" alt="Personal OS" />
        <h2>工作空间未能正常显示</h2>
        <p>
          请重新打开页面。若仍然失败，请更新 Android 系统 WebView 或浏览器。
        </p>
        <button className="primary" onClick={() => location.reload()}>
          重新加载
        </button>
      </main>
    );
  }
}
