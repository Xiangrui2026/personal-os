import React, { useEffect, useRef, useState } from "react";
import {
  AppRegistry,
  AppState,
  BackHandler,
  NativeModules,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { Recovery } from "./Recovery";
import {
  allowed,
  iam,
  message,
  networkFailure,
  probe,
  site,
} from "./workspace";

const source = { uri: site };
const incompatible =
  "页面未能显示。请更新 Android 系统 WebView 或 Chrome，或使用浏览器打开。";
function Workspace({ retry, software }) {
  const web = useRef(null),
    back = useRef(false),
    ready = useRef(false);
  const version = NativeModules.Agenda?.webViewVersion;
  const [issue, setIssue] = useState(
    version === "missing"
      ? "系统网页组件不可用。请在系统设置里启用或更新 Android 系统 WebView。"
      : "",
  );
  const [loading, setLoading] = useState(true);
  function finish() {
    ready.current = true;
    setLoading(false);
  }
  useEffect(() => {
    if (issue || !loading) return;
    let guard;
    const watch = (state) => {
      clearTimeout(guard);
      if (state && state !== "active") return;
      guard = setTimeout(() => {
        if (!ready.current)
          setIssue(
            "等待页面响应超时。请检查网络，或尝试更新 Android 系统 WebView。",
          );
      }, 24000);
    };
    watch(AppState.currentState);
    const subscription = AppState.addEventListener("change", watch);
    return () => {
      clearTimeout(guard);
      subscription.remove();
    };
  }, [loading, issue]);
  useEffect(() => {
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!web.current || !back.current) return false;
      web.current.goBack();
      return true;
    });
    return () => listener.remove();
  }, []);
  return (
    <View style={{ flex: 1 }}>
      {!issue && (
        <View
          style={{ flex: 1 }}
          pointerEvents={loading ? "none" : "auto"}
          importantForAccessibility={loading ? "no-hide-descendants" : "auto"}
        >
          <WebView
            ref={web}
            source={source}
            applicationNameForUserAgent="PersonalOS-Android"
            style={{ flex: 1, backgroundColor: "#fff" }}
            originWhitelist={["*"]}
            onShouldStartLoadWithRequest={(r) => allowed(r.url)}
            allowFileAccess={false}
            mixedContentMode="never"
            thirdPartyCookiesEnabled={false}
            javaScriptCanOpenWindowsAutomatically={false}
            domStorageEnabled
            androidLayerType={software ? "software" : "none"}
            onNavigationStateChange={(s) => {
              back.current = s.canGoBack;
            }}
            onLoad={({ nativeEvent }) => {
              if (nativeEvent.url.startsWith(iam)) finish();
            }}
            onError={({ nativeEvent }) =>
              setIssue(networkFailure(nativeEvent.code))
            }
            onHttpError={({ nativeEvent }) =>
              setIssue(
                "服务器返回 HTTP " + nativeEvent.statusCode + "，请稍后重试。",
              )
            }
            injectedJavaScript={probe}
            onMessage={({ nativeEvent }) => {
              const msg = message(nativeEvent);
              if (!msg) return;
              if (msg.type === "error") {
                setIssue(incompatible);
                return;
              }
              if (msg.type === "snapshot")
                NativeModules.Agenda?.update(msg.payload);
              finish();
            }}
            renderError={() => null}
            onRenderProcessGone={() =>
              setIssue("系统已停止网页进程。重新连接将使用兼容渲染模式。")
            }
          />
        </View>
      )}
      {(!!issue || loading) && (
        <Recovery issue={issue} version={version} retry={retry} />
      )}
    </View>
  );
}
function PersonalOS() {
  const [attempt, restart] = useState(0);
  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: "#fff" }}>
        <Workspace
          key={attempt}
          software={attempt > 0}
          retry={() => restart((n) => n + 1)}
        />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
AppRegistry.registerComponent("PersonalOS", () => PersonalOS);
