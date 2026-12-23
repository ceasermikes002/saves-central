import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import * as Haptics from "expo-haptics";
import * as SplashScreen from "expo-splash-screen";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PlatformIcon } from "@/components/platforms";
import { BrandMark } from "@/components/ui";
import { colors, fonts, motion, platformColors } from "@/theme";

/**
 * Matches `expo-splash-screen`'s `imageWidth` in `app.json` so the native
 * launch screen hands off to this animated mark with zero position or scale jump.
 */
export const SPLASH_MARK_SIZE = 96;

/**
 * Base diameter of the expanding electric-lime flood layer. Slightly smaller
 * than `SPLASH_MARK_SIZE` so it stays completely tucked behind the squircle
 * on frame 0 before erupting outward into a full-screen green canvas.
 */
const FLOOD_BASE_SIZE = 88;
const CURTAIN_LIP_RADIUS = 36;

const OUT_EXPO = Easing.bezier(...motion.easing.outExpo);
const EDITORIAL_EASE = Easing.bezier(...motion.easing.editorial);
/** Accelerating magnetic pull curve so orbiting icons stay clearly visible, then zip cleanly into the logo. */
const MAGNETIC_PULL_EASE = Easing.bezier(0.55, 0.04, 0.9, 0.25);
/** Confident ease-in-out curve for the green curtain sweeping cleanly off-screen. */
const CURTAIN_SWEEP_EASE = Easing.bezier(0.76, 0, 0.24, 1);

interface OrbitCardSpec {
  id: "instagram" | "x" | "youtube" | "pinterest" | "tiktok";
  startX: number;
  startY: number;
  startRotate: string;
  appearDelay: number;
  pullDelay: number;
}

/**
 * Balanced 5-point asymmetric constellation for all five save sources.
 * Positioned generously outside the center mark so every icon registers
 * clearly on the flooded `#B4F81A` canvas before getting pulled into the hub.
 */
const ORBIT_CARDS: readonly OrbitCardSpec[] = [
  {
    id: "instagram",
    startX: -108,
    startY: -88,
    startRotate: "-11deg",
    appearDelay: 450,
    pullDelay: 1000,
  },
  {
    id: "x",
    startX: 108,
    startY: -84,
    startRotate: "9deg",
    appearDelay: 505,
    pullDelay: 1075,
  },
  {
    id: "youtube",
    startX: -126,
    startY: 26,
    startRotate: "7deg",
    appearDelay: 560,
    pullDelay: 1150,
  },
  {
    id: "pinterest",
    startX: 124,
    startY: 30,
    startRotate: "-9deg",
    appearDelay: 615,
    pullDelay: 1225,
  },
  {
    id: "tiktok",
    startX: 2,
    startY: 126,
    startRotate: "-5deg",
    appearDelay: 670,
    pullDelay: 1300,
  },
];

const HOLD_BEFORE_EXIT_MS = 520;
const REDUCED_HOLD_MS = 420;
const EXIT_CURTAIN_DURATION_MS = 560;
const REDUCED_EXIT_DURATION_MS = 280;
const TAP_TO_SKIP_UNLOCK_MS = 1650;

export interface AnimatedSplashScreenProps {
  /**
   * True once auth/session hydration has settled so the underlying route is
   * ready to be revealed beneath the departing green curtain.
   */
  isReady: boolean;
  /** Called after the exit transition finishes so the parent can unmount the overlay. */
  onFinish: () => void;
}

/**
 * Electric-lime flood-in and curtain-sweep splash screen for Saves Central.
 *
 * Choreography:
 * 1. Seamless native hand-off on warm ivory `#FFFDF8` with the `96pt` lime
 *    S-bookmark squircle locked at exact geometric screen center.
 * 2. The `#B4F81A` brand green erupts radially out of the squircle to drench
 *    the entire screen; because the squircle fill matches `#B4F81A` identically,
 *    its outer border melts into the canvas leaving the crisp `#050406`
 *    S-bookmark emblem standing directly on electric lime.
 * 3. Four warm-ivory platform save cards fold into the hub while `Saves Central`
 *    and the tagline reveal in high-contrast `#050406` ink.
 * 4. Once hydrated, the full-bleed `#B4F81A` green curtain sweeps cleanly up
 *    and off-screen (curved bottom lip) to unveil the already-mounted app.
 *
 * All animations use GPU-only `transform` and `opacity` (`useNativeDriver: true`)
 * and degrade cleanly to a calm opacity crossfade when OS Reduce Motion is on.
 */
export function AnimatedSplashScreen({
  isReady,
  onFinish,
}: AnimatedSplashScreenProps) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();

  // Compute scale large enough to cover the full diagonal of any phone or tablet.
  const floodTargetScale = useMemo(
    () => Math.ceil(Math.hypot(width, height) / FLOOD_BASE_SIZE) + 1.5,
    [width, height],
  );
  // Keep orbiting cards inside narrow cover screens (~300–340dp) and compact split panes.
  const orbitScale = useMemo(
    () => Math.min(1, Math.max(0.68, (Math.min(width, height) - 64) / 304)),
    [width, height],
  );
  const curtainExitYTarget = -(height + CURTAIN_LIP_RADIUS * 2 + 48);

  const [isExiting, setIsExiting] = useState(false);
  const [canSkip, setCanSkip] = useState(false);
  const [showHydratingStatus, setShowHydratingStatus] = useState(false);
  const [sequenceComplete, setSequenceComplete] = useState(false);
  const [reduceMotion, setReduceMotion] = useState<boolean | null>(null);

  const nativeHiddenRef = useRef(false);
  const exitStartedRef = useRef(false);
  const mountedRef = useRef(true);
  const isReadyRef = useRef(isReady);
  isReadyRef.current = isReady;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Warm-ivory `#FFFDF8` backing visible only while the lime circle floods in,
  // then dropped to 0 so the live app underneath is directly revealed on exit.
  const basePaperOpacity = useRef(new Animated.Value(1)).current;

  // Expanding `#B4F81A` radial flood + solid curtain layer for crisp curved exit.
  const floodCircleScale = useRef(new Animated.Value(0.96)).current;
  const floodCircleOpacity = useRef(new Animated.Value(1)).current;
  const curtainSurfaceOpacity = useRef(new Animated.Value(0)).current;
  const curtainTranslateY = useRef(new Animated.Value(0)).current;
  const reducedOverlayOpacity = useRef(new Animated.Value(1)).current;

  // Content group inside the lime curtain (fades & glides slightly as curtain lifts)
  const contentOpacity = useRef(new Animated.Value(1)).current;
  const contentExitY = useRef(new Animated.Value(0)).current;

  // Archival ink corner ticks & hero mark choreography
  const frameOpacity = useRef(new Animated.Value(0)).current;
  const heroLiftY = useRef(new Animated.Value(0)).current;
  const markScale = useRef(new Animated.Value(1)).current;

  // Typography reveal values (ink on electric lime)
  const wordmarkY = useRef(new Animated.Value(30)).current;
  const wordmarkOpacity = useRef(new Animated.Value(0)).current;
  const ruleScaleX = useRef(new Animated.Value(0)).current;
  const taglineY = useRef(new Animated.Value(10)).current;
  const taglineOpacity = useRef(new Animated.Value(0)).current;

  // Truthful hydration footer (shown only if auth check outlasts the entrance)
  const statusOpacity = useRef(new Animated.Value(0)).current;
  const dotValues = useRef([
    new Animated.Value(0.28),
    new Animated.Value(0.28),
    new Animated.Value(0.28),
  ]).current;

  // Converging save card values: separate appear progress (pop-in & hover)
  // from pull progress (accelerating magnetic suction into the S-bookmark).
  const cardAppear = useRef(
    ORBIT_CARDS.map(() => new Animated.Value(0)),
  ).current;
  const cardPull = useRef(
    ORBIT_CARDS.map(() => new Animated.Value(0)),
  ).current;

  const hideNativeSplashOnce = useCallback(() => {
    if (nativeHiddenRef.current) return;
    nativeHiddenRef.current = true;
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  // Safety net so the native launch screen can never stay stuck if layout delays.
  useEffect(() => {
    const safetyTimer = setTimeout(hideNativeSplashOnce, 450);
    return () => clearTimeout(safetyTimer);
  }, [hideNativeSplashOnce]);

  // Resolve OS Reduce Motion before starting choreography.
  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) setReduceMotion(Boolean(enabled));
      })
      .catch(() => {
        if (active) setReduceMotion(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const triggerExit = useCallback(() => {
    if (exitStartedRef.current) return;
    exitStartedRef.current = true;
    setIsExiting(true);

    // Ensure the warm-paper launch backing is gone so the live app shines through.
    basePaperOpacity.setValue(0);

    if (reduceMotion) {
      Animated.timing(reducedOverlayOpacity, {
        toValue: 0,
        duration: REDUCED_EXIT_DURATION_MS,
        easing: EDITORIAL_EASE,
        useNativeDriver: true,
      }).start(() => {
        if (mountedRef.current) {
          onFinish();
        }
      });
      return;
    }

    // Ensure the solid curved-bottom curtain is active and the radial circle is hidden.
    curtainSurfaceOpacity.setValue(1);
    floodCircleOpacity.setValue(0);

    Animated.parallel([
      // Hero content glides gently upward and clears just ahead of the bottom lip
      Animated.timing(contentOpacity, {
        toValue: 0,
        duration: 240,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(contentExitY, {
        toValue: -42,
        duration: 300,
        easing: EDITORIAL_EASE,
        useNativeDriver: true,
      }),
      // Full-bleed electric-lime curtain sweeps cleanly up and away off-screen
      Animated.sequence([
        Animated.delay(55),
        Animated.timing(curtainTranslateY, {
          toValue: curtainExitYTarget,
          duration: EXIT_CURTAIN_DURATION_MS,
          easing: CURTAIN_SWEEP_EASE,
          useNativeDriver: true,
        }),
      ]),
    ]).start(() => {
      if (mountedRef.current) {
        onFinish();
      }
    });
  }, [
    basePaperOpacity,
    contentExitY,
    contentOpacity,
    curtainExitYTarget,
    curtainSurfaceOpacity,
    curtainTranslateY,
    floodCircleOpacity,
    onFinish,
    reduceMotion,
    reducedOverlayOpacity,
  ]);

  // Run the entrance choreography once Reduce Motion resolves.
  useEffect(() => {
    if (reduceMotion === null) return;

    if (reduceMotion) {
      // Calm Reduce Motion path: settle directly on the lime brand canvas with opacity only.
      floodCircleOpacity.setValue(0);
      basePaperOpacity.setValue(0);
      heroLiftY.setValue(-28);
      wordmarkY.setValue(0);
      taglineY.setValue(0);
      ruleScaleX.setValue(1);

      const reducedEntrance = Animated.parallel([
        Animated.timing(curtainSurfaceOpacity, {
          toValue: 1,
          duration: 260,
          easing: EDITORIAL_EASE,
          useNativeDriver: true,
        }),
        Animated.timing(frameOpacity, {
          toValue: 1,
          duration: 260,
          easing: EDITORIAL_EASE,
          useNativeDriver: true,
        }),
        Animated.timing(wordmarkOpacity, {
          toValue: 1,
          duration: 280,
          easing: EDITORIAL_EASE,
          useNativeDriver: true,
        }),
        Animated.timing(taglineOpacity, {
          toValue: 1,
          duration: 280,
          easing: EDITORIAL_EASE,
          useNativeDriver: true,
        }),
      ]);

      reducedEntrance.start();
      const timer = setTimeout(() => {
        setSequenceComplete(true);
      }, REDUCED_HOLD_MS);

      return () => {
        reducedEntrance.stop();
        clearTimeout(timer);
      };
    }

    const cardAnimations = ORBIT_CARDS.map((spec, index) => {
      const appear = cardAppear[index];
      const pull = cardPull[index];
      if (!appear || !pull) {
        return Animated.delay(0);
      }
      return Animated.parallel([
        // Pop cleanly into open green space once the flood lands
        Animated.sequence([
          Animated.delay(spec.appearDelay),
          Animated.timing(appear, {
            toValue: 1,
            duration: 240,
            easing: OUT_EXPO,
            useNativeDriver: true,
          }),
        ]),
        // Hold briefly in orbit, then accelerate magnetically into the center mark
        Animated.sequence([
          Animated.delay(spec.pullDelay),
          Animated.timing(pull, {
            toValue: 1,
            duration: 460,
            easing: MAGNETIC_PULL_EASE,
            useNativeDriver: true,
          }),
        ]),
      ]);
    });

    const hapticTimer = setTimeout(() => {
      if (Platform.OS !== "web" && !exitStartedRef.current) {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      }
    }, 1620);

    const skipUnlockTimer = setTimeout(() => {
      setCanSkip(true);
    }, TAP_TO_SKIP_UNLOCK_MS);

    const sequence = Animated.parallel([
      // 1. Electric-lime `#B4F81A` floods radially out of the centered squircle
      //    to drench the viewport, then hands off seamlessly to the solid curtain sheet.
      Animated.sequence([
        Animated.delay(60),
        Animated.timing(floodCircleScale, {
          toValue: floodTargetScale,
          duration: 580,
          easing: OUT_EXPO,
          useNativeDriver: true,
        }),
        Animated.parallel([
          Animated.timing(curtainSurfaceOpacity, {
            toValue: 1,
            duration: 16,
            useNativeDriver: true,
          }),
          Animated.timing(basePaperOpacity, {
            toValue: 0,
            duration: 16,
            useNativeDriver: true,
          }),
        ]),
        Animated.timing(floodCircleOpacity, {
          toValue: 0,
          duration: 16,
          useNativeDriver: true,
        }),
      ]),

      // 2. Subtle archival ink corner ticks appear once the green canvas lands
      Animated.sequence([
        Animated.delay(340),
        Animated.timing(frameOpacity, {
          toValue: 1,
          duration: 360,
          easing: EDITORIAL_EASE,
          useNativeDriver: true,
        }),
      ]),

      // 3. Five warm-ivory platform save cards pop in, hover visibly, then suck into the hub
      Animated.parallel(cardAnimations),

      // 4. S-bookmark swells softly as lime erupts, then catches the sucked-in saves
      Animated.sequence([
        Animated.delay(90),
        Animated.timing(markScale, {
          toValue: 1.07,
          duration: 420,
          easing: OUT_EXPO,
          useNativeDriver: true,
        }),
        Animated.delay(1030),
        Animated.timing(markScale, {
          toValue: 1.15,
          duration: 150,
          easing: OUT_EXPO,
          useNativeDriver: true,
        }),
        Animated.timing(markScale, {
          toValue: 1.04,
          duration: 280,
          easing: EDITORIAL_EASE,
          useNativeDriver: true,
        }),
      ]),

      // 5. Center assembly lifts smoothly as `Saves Central` and tagline reveal
      Animated.sequence([
        Animated.delay(1600),
        Animated.timing(heroLiftY, {
          toValue: -36,
          duration: 480,
          easing: OUT_EXPO,
          useNativeDriver: true,
        }),
      ]),

      Animated.sequence([
        Animated.delay(1670),
        Animated.parallel([
          Animated.timing(wordmarkY, {
            toValue: 0,
            duration: 420,
            easing: OUT_EXPO,
            useNativeDriver: true,
          }),
          Animated.timing(wordmarkOpacity, {
            toValue: 1,
            duration: 320,
            easing: EDITORIAL_EASE,
            useNativeDriver: true,
          }),
          Animated.sequence([
            Animated.delay(110),
            Animated.timing(ruleScaleX, {
              toValue: 1,
              duration: 340,
              easing: OUT_EXPO,
              useNativeDriver: true,
            }),
          ]),
          Animated.sequence([
            Animated.delay(170),
            Animated.parallel([
              Animated.timing(taglineY, {
                toValue: 0,
                duration: 340,
                easing: OUT_EXPO,
                useNativeDriver: true,
              }),
              Animated.timing(taglineOpacity, {
                toValue: 1,
                duration: 300,
                easing: EDITORIAL_EASE,
                useNativeDriver: true,
              }),
            ]),
          ]),
        ]),
      ]),
    ]);

    sequence.start(({ finished }) => {
      if (finished) {
        setSequenceComplete(true);
      }
    });

    return () => {
      clearTimeout(hapticTimer);
      clearTimeout(skipUnlockTimer);
      sequence.stop();
    };
  }, [
    basePaperOpacity,
    cardAppear,
    cardPull,
    curtainSurfaceOpacity,
    floodCircleOpacity,
    floodCircleScale,
    floodTargetScale,
    frameOpacity,
    heroLiftY,
    markScale,
    reduceMotion,
    ruleScaleX,
    taglineOpacity,
    taglineY,
    wordmarkOpacity,
    wordmarkY,
  ]);

  // Sweep the green curtain away once BOTH the focal sequence and hydration complete.
  useEffect(() => {
    if (!sequenceComplete) return;

    if (isReady) {
      const holdTimer = setTimeout(
        triggerExit,
        reduceMotion ? 80 : HOLD_BEFORE_EXIT_MS,
      );
      return () => clearTimeout(holdTimer);
    }

    setShowHydratingStatus(true);
    return undefined;
  }, [isReady, reduceMotion, sequenceComplete, triggerExit]);

  // Animate the 3-dot ink loader only when hydration genuinely outlasts the reveal.
  useEffect(() => {
    if (!showHydratingStatus || isExiting) return;

    Animated.timing(statusOpacity, {
      toValue: 1,
      duration: 240,
      easing: EDITORIAL_EASE,
      useNativeDriver: true,
    }).start();

    if (reduceMotion) return;

    const loops = dotValues.map((val, index) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(index * 140),
          Animated.timing(val, {
            toValue: 1,
            duration: 340,
            easing: EDITORIAL_EASE,
            useNativeDriver: true,
          }),
          Animated.timing(val, {
            toValue: 0.28,
            duration: 340,
            easing: EDITORIAL_EASE,
            useNativeDriver: true,
          }),
          Animated.delay((2 - index) * 140),
        ]),
      ),
    );

    loops.forEach((loop) => loop.start());
    return () => {
      loops.forEach((loop) => loop.stop());
    };
  }, [dotValues, isExiting, reduceMotion, showHydratingStatus, statusOpacity]);

  const handleEarlyDismiss = useCallback(() => {
    if (canSkip && isReadyRef.current) {
      triggerExit();
    }
  }, [canSkip, triggerExit]);

  return (
    <Animated.View
      onLayout={hideNativeSplashOnce}
      pointerEvents={isExiting ? "none" : "auto"}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Opening Saves Central"
      style={[styles.overlay, { opacity: reducedOverlayOpacity }]}
    >
      {/* Layer 1: Warm-ivory hand-off paper that clears once `#B4F81A` covers screen */}
      <Animated.View
        pointerEvents="none"
        style={[styles.basePaper, { opacity: basePaperOpacity }]}
      />

      {/* Layer 2: Electric-lime flood + sweeping exit curtain */}
      <Animated.View
        style={[
          styles.curtainWrapper,
          { transform: [{ translateY: curtainTranslateY }] },
        ]}
      >
        {/* Solid `#B4F81A` curtain surface with curved bottom lip for the upward sweep */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.curtainSurface,
            { opacity: curtainSurfaceOpacity },
          ]}
        />

        {/* Radial `#B4F81A` flood originating directly behind the centered squircle */}
        {!reduceMotion && (
          <View pointerEvents="none" style={styles.floodOrigin}>
            <Animated.View
              style={[
                styles.floodCircle,
                {
                  opacity: floodCircleOpacity,
                  transform: [{ scale: floodCircleScale }],
                },
              ]}
            />
          </View>
        )}

        <Pressable
          style={styles.pressLayer}
          onPress={handleEarlyDismiss}
          accessible={false}
        >
          <Animated.View
            pointerEvents="none"
            style={[
              styles.contentLayer,
              {
                opacity: contentOpacity,
                transform: [{ translateY: contentExitY }],
              },
            ]}
          >
            {/* Subtle ink corner registration ticks framed inside safe-area insets */}
            <Animated.View
              style={[
                styles.cropFrame,
                {
                  top: insets.top + 22,
                  bottom: insets.bottom + 22,
                  opacity: frameOpacity,
                },
              ]}
            >
              <View style={[styles.cropTick, styles.cropTopLeft]} />
              <View style={[styles.cropTick, styles.cropTopRight]} />
              <View style={[styles.cropTick, styles.cropBottomLeft]} />
              <View style={[styles.cropTick, styles.cropBottomRight]} />
            </Animated.View>

            {/*
             * Center hero stage: anchored at exact geometric screen center so
             * `BrandMark` matches native `expo-splash-screen` pixel-for-pixel
             * on frame 0 before the lime erupts and the lockup glides upward.
             */}
            <Animated.View
              style={[
                styles.centerStage,
                { transform: [{ translateY: heroLiftY }] },
              ]}
            >
              {/* Converging warm-ivory save cards on the electric-lime canvas */}
              {!reduceMotion &&
                ORBIT_CARDS.map((card, index) => {
                  const appear = cardAppear[index];
                  const pull = cardPull[index];
                  if (!appear || !pull) return null;

                  const translateX = pull.interpolate({
                    inputRange: [0, 1],
                    outputRange: [card.startX * orbitScale, 0],
                  });
                  const translateY = pull.interpolate({
                    inputRange: [0, 1],
                    outputRange: [card.startY * orbitScale, 0],
                  });
                  const rotate = pull.interpolate({
                    inputRange: [0, 1],
                    outputRange: [card.startRotate, "0deg"],
                  });
                  const appearScale = appear.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0.68, 1],
                  });
                  const pullScale = pull.interpolate({
                    inputRange: [0, 0.72, 1],
                    outputRange: [1, 0.94, 0.42],
                  });
                  const pullOpacity = pull.interpolate({
                    inputRange: [0, 0.82, 1],
                    outputRange: [1, 1, 0],
                  });
                  const opacity = Animated.multiply(appear, pullOpacity);
                  const scale = Animated.multiply(appearScale, pullScale);
                  const palette = platformColors[card.id];

                  return (
                    <Animated.View
                      key={card.id}
                      style={[
                        styles.orbitCard,
                        {
                          opacity,
                          transform: [
                            { translateX },
                            { translateY },
                            { rotate },
                            { scale },
                          ],
                        },
                      ]}
                    >
                      <PlatformIcon
                        platform={card.id}
                        size={22}
                        color={palette.fg}
                      />
                    </Animated.View>
                  );
                })}

              {/*
               * Primary Saves Central mark without drop shadow so its `#B4F81A`
               * squircle merges invisibly into the full-screen lime flood,
               * leaving the crisp `#050406` S-bookmark standing cleanly on green.
               */}
              <Animated.View
                style={[
                  styles.markAnchor,
                  { transform: [{ scale: markScale }] },
                ]}
              >
                <BrandMark size={SPLASH_MARK_SIZE} />
              </Animated.View>

              {/* Editorial wordmark & ink hairline anchored beneath the emblem */}
              <View style={styles.typographyBlock}>
                <View style={styles.wordmarkMask}>
                  <Animated.Text
                    maxFontSizeMultiplier={1.25}
                    style={[
                      styles.wordmark,
                      {
                        opacity: wordmarkOpacity,
                        transform: [{ translateY: wordmarkY }],
                      },
                    ]}
                  >
                    Saves Central
                  </Animated.Text>
                </View>

                <Animated.View
                  style={[
                    styles.inkRule,
                    { transform: [{ scaleX: ruleScaleX }] },
                  ]}
                />

                <Animated.Text
                  maxFontSizeMultiplier={1.25}
                  style={[
                    styles.tagline,
                    {
                      opacity: taglineOpacity,
                      transform: [{ translateY: taglineY }],
                    },
                  ]}
                >
                  One calm library for everything you save.
                </Animated.Text>
              </View>
            </Animated.View>

            {/* Truthful hydration status footer (only appears if session restore outlasts reveal) */}
            {showHydratingStatus && (
              <Animated.View
                style={[
                  styles.statusFooter,
                  {
                    bottom: insets.bottom + 34,
                    opacity: statusOpacity,
                  },
                ]}
              >
                <View style={styles.dotRow}>
                  {dotValues.map((dotOpacity, index) => (
                    <Animated.View
                      key={index}
                      style={[
                        styles.dot,
                        {
                          opacity: dotOpacity,
                          transform: [
                            {
                              scale: dotOpacity.interpolate({
                                inputRange: [0.28, 1],
                                outputRange: [0.85, 1.15],
                              }),
                            },
                          ],
                        },
                      ]}
                    />
                  ))}
                </View>
                <Text maxFontSizeMultiplier={1.2} style={styles.statusText}>
                  Opening your library
                </Text>
              </Animated.View>
            )}
          </Animated.View>
        </Pressable>
      </Animated.View>
    </Animated.View>
  );
}

const CROP_SIZE = 14;
const CROP_THICKNESS = 1.25;

const styles = StyleSheet.create({
  overlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 1000,
    overflow: "hidden",
  },
  basePaper: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: colors.background,
  },
  curtainWrapper: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  curtainSurface: {
    position: "absolute",
    top: -40,
    right: 0,
    bottom: -CURTAIN_LIP_RADIUS,
    left: 0,
    backgroundColor: colors.accent,
    borderBottomLeftRadius: CURTAIN_LIP_RADIUS,
    borderBottomRightRadius: CURTAIN_LIP_RADIUS,
    borderCurve: "continuous",
  },
  floodOrigin: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  floodCircle: {
    width: FLOOD_BASE_SIZE,
    height: FLOOD_BASE_SIZE,
    borderRadius: FLOOD_BASE_SIZE / 2,
    backgroundColor: colors.accent,
  },
  pressLayer: {
    flex: 1,
  },
  contentLayer: {
    flex: 1,
  },
  cropFrame: {
    position: "absolute",
    left: 24,
    right: 24,
  },
  cropTick: {
    position: "absolute",
    width: CROP_SIZE,
    height: CROP_SIZE,
    borderColor: "rgba(5, 4, 6, 0.16)",
  },
  cropTopLeft: {
    top: 0,
    left: 0,
    borderTopWidth: CROP_THICKNESS,
    borderLeftWidth: CROP_THICKNESS,
  },
  cropTopRight: {
    top: 0,
    right: 0,
    borderTopWidth: CROP_THICKNESS,
    borderRightWidth: CROP_THICKNESS,
  },
  cropBottomLeft: {
    bottom: 0,
    left: 0,
    borderBottomWidth: CROP_THICKNESS,
    borderLeftWidth: CROP_THICKNESS,
  },
  cropBottomRight: {
    bottom: 0,
    right: 0,
    borderBottomWidth: CROP_THICKNESS,
    borderRightWidth: CROP_THICKNESS,
  },
  centerStage: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  orbitCard: {
    position: "absolute",
    width: 52,
    height: 52,
    borderRadius: 15,
    borderCurve: "continuous",
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: "rgba(5, 4, 6, 0.14)",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: colors.ink,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.14,
    shadowRadius: 14,
    elevation: 4,
  },
  markAnchor: {
    zIndex: 2,
  },
  typographyBlock: {
    position: "absolute",
    top: "50%",
    marginTop: SPLASH_MARK_SIZE / 2 + 22,
    left: 28,
    right: 28,
    alignItems: "center",
  },
  wordmarkMask: {
    overflow: "hidden",
    paddingBottom: 2,
  },
  wordmark: {
    fontFamily: fonts.bold,
    fontSize: 32,
    lineHeight: 38,
    letterSpacing: -1.0,
    color: colors.ink,
    textAlign: "center",
  },
  inkRule: {
    width: 44,
    height: 3,
    borderRadius: 1.5,
    backgroundColor: colors.ink,
    marginTop: 10,
    marginBottom: 12,
  },
  tagline: {
    fontFamily: fonts.medium,
    fontSize: 15,
    lineHeight: 22,
    color: "rgba(5, 4, 6, 0.72)",
    textAlign: "center",
    maxWidth: 260,
  },
  statusFooter: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
    gap: 8,
  },
  dotRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.ink,
  },
  statusText: {
    fontFamily: fonts.medium,
    fontSize: 12,
    lineHeight: 16,
    color: "rgba(5, 4, 6, 0.72)",
  },
});
