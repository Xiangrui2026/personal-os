import React from "react";
import {
  ActivityIndicator,
  Linking,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { site } from "./workspace";

export function Recovery({ issue, version, retry }) {
  const [noBrowser, setNoBrowser] = React.useState(false);
  return (
    <View style={styles.layer} accessibilityViewIsModal>
      <View style={styles.card}>
        <Text style={styles.brand}>Personal OS</Text>
        {issue ? (
          <>
            <Text style={styles.title} accessibilityRole="header">
              工作空间未能打开
            </Text>
            <Text style={styles.detail}>{issue}</Text>
            <TouchableOpacity
              accessibilityRole="button"
              style={styles.retry}
              onPress={retry}
            >
              <Text style={styles.action}>重新连接</Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityRole="button"
              style={styles.browser}
              onPress={() =>
                Linking.openURL(site).catch(() => setNoBrowser(true))
              }
            >
              <Text style={styles.link}>在浏览器中打开</Text>
            </TouchableOpacity>
            {noBrowser && (
              <Text selectable style={styles.detail}>
                {site}
              </Text>
            )}
            <Text style={styles.meta}>
              Android API {Platform.Version} · WebView {version || "未知"}
            </Text>
          </>
        ) : (
          <>
            <ActivityIndicator color="#245ee7" size="large" />
            <Text style={styles.detail}>正在打开工作空间…</Text>
          </>
        )}
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  layer: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#f6f8fc",
    padding: 24,
    elevation: 2,
  },
  card: {
    width: "100%",
    maxWidth: 400,
    borderRadius: 22,
    backgroundColor: "white",
    padding: 26,
    borderColor: "#e0e7f2",
    borderWidth: 1,
  },
  brand: {
    fontSize: 19,
    color: "#2159d5",
    fontWeight: "700",
    marginBottom: 22,
    textAlign: "center",
  },
  title: {
    textAlign: "center",
    fontWeight: "600",
    fontSize: 20,
    color: "#172642",
  },
  detail: {
    color: "#586985",
    marginTop: 12,
    fontSize: 15,
    textAlign: "center",
    lineHeight: 24,
  },
  retry: {
    backgroundColor: "#245ee7",
    padding: 14,
    borderRadius: 10,
    marginTop: 20,
  },
  action: {
    textAlign: "center",
    fontSize: 16,
    fontWeight: "600",
    color: "white",
  },
  browser: { padding: 14, marginTop: 2 },
  link: { textAlign: "center", fontSize: 15, color: "#2159d5" },
  meta: { color: "#64748b", fontSize: 12, textAlign: "center", marginTop: 12 },
});
