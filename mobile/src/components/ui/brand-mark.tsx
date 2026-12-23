import React from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { Image } from "expo-image";
import { shadows } from "@/theme";

const SPLASH_MARK_SOURCE = require("../../../assets/images/splash-icon.png");

export interface BrandMarkProps {
  /** Square edge length in density-independent points. Defaults to 32. */
  size?: number;
  /** Applies a soft ink-tinted elevation shadow beneath the squircle. */
  elevated?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Saves Central squircle emblem rendered from the alpha-transparent high-res
 * `splash-icon.png` asset so it sits cleanly on `#FFFDF8` warm paper without
 * the white matte halo present in the original marketing PNG.
 */
export function BrandMark({
  size = 32,
  elevated = false,
  style,
}: BrandMarkProps) {
  return (
    <View
      style={[
        styles.container,
        { width: size, height: size },
        elevated && shadows.mark,
        style,
      ]}
    >
      <Image
        source={SPLASH_MARK_SOURCE}
        style={styles.image}
        contentFit="contain"
        transition={0}
        cachePolicy="memory"
        accessible={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: "center",
    justifyContent: "center",
  },
  image: {
    width: "100%",
    height: "100%",
  },
});
