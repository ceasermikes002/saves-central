import React, { useMemo, useState } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { Image } from "expo-image";
import { SvgXml } from "react-native-svg";
import {
  buildUserAvatarSvg,
  parseUserAvatarImage,
  type WinkfoldAvatarConfig,
} from "@/lib/avatar";
import { colors, radii } from "@/theme";

export interface UserAvatarProps {
  user: {
    email?: string | null;
    name?: string | null;
    image?: string | null;
  };
  size?: number;
  /** Optional unsaved Winkfold config for live customization preview. */
  overrideConfig?: WinkfoldAvatarConfig | null;
  style?: StyleProp<ViewStyle>;
}

/**
 * Native profile avatar powered by `@winkfold/avatars/core` + `react-native-svg`.
 *
 * Mirrors the web `UserAvatar` component: renders external HTTPS profile photos
 * when present (falling back to Winkfold SVG on error), or renders the user's
 * saved `winkfold:v1?...` / deterministic email-seeded Winkfold SVG natively.
 */
export function UserAvatar({
  user,
  size = 44,
  overrideConfig,
  style,
}: UserAvatarProps) {
  const [imageError, setImageError] = useState(false);

  const parsed = useMemo(
    () =>
      overrideConfig !== undefined
        ? overrideConfig
          ? ({ kind: "winkfold", config: overrideConfig } as const)
          : ({ kind: "default" } as const)
        : parseUserAvatarImage(user.image),
    [overrideConfig, user.image],
  );

  const svgXml = useMemo(
    () => buildUserAvatarSvg(user, size, overrideConfig),
    [user, size, overrideConfig],
  );

  const externalUrl = parsed.kind === "url" && !imageError ? parsed.url : null;

  return (
    <View style={[styles.container, { width: size, height: size }, style]}>
      {externalUrl ? (
        <Image
          source={{ uri: externalUrl }}
          style={{ width: size, height: size, borderRadius: radii.pill }}
          contentFit="cover"
          onError={() => setImageError(true)}
        />
      ) : (
        <SvgXml xml={svgXml} width={size} height={size} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    backgroundColor: colors.background,
  },
});
