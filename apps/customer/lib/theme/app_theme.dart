import 'package:deligro_motion/deligro_motion.dart' show FestivalPalette, interFamily, interStyle, monoStyle;
import 'package:flutter/material.dart';

/// Deligro's colour tokens, copied from src/app/globals.css so the app and the
/// website look like one product. Read them with `context.colors`.
@immutable
class AppColors extends ThemeExtension<AppColors> {
  const AppColors({
    required this.bg,
    required this.surface,
    required this.surface2,
    required this.ink,
    required this.muted,
    required this.line,
    required this.accent,
    required this.accentSoft,
    required this.accentInk,
    required this.onAccent,
    required this.green,
    required this.greenSoft,
    required this.deal,
    required this.dealSoft,
    required this.pop,
    required this.popInk,
    required this.blue,
    required this.onGreen,
    required this.onDeal,
    required this.onMedia,
    required this.scrim,
  });

  final Color bg;
  final Color surface;
  final Color surface2;
  final Color ink;
  final Color muted;
  final Color line;
  final Color accent;
  final Color accentSoft;
  final Color accentInk;
  final Color onAccent;
  final Color green;
  final Color greenSoft;
  final Color deal;
  final Color dealSoft;
  final Color pop;
  final Color popInk;
  final Color blue;

  /// Text and icons on a solid [green] or [deal] fill. White reads on the
  /// light palette's deep green and red; the dark palette's brighter ones need
  /// ink (white on #2ED47F is 1.9:1).
  final Color onGreen;
  final Color onDeal;

  /// Text over a photo, always behind [scrim] or a darkened gradient. Not
  /// theme-dependent: the photo is the background in both modes.
  final Color onMedia;

  /// The dark end of a photo scrim.
  final Color scrim;

  /// FSSAI veg and non-veg marks. Regulatory colours, the same in both
  /// palettes.
  static const vegMark = Color(0xFF0F7A48);
  static const nonVegMark = Color(0xFFB3261E);

  /// Fallback tint for a photo tile with no gradient of its own.
  static const tintFallback = [Color(0xFFF6C453), Color(0xFFE8552D)];

  static const light = AppColors(
    bg: Color(0xFFF4F3F0),
    surface: Color(0xFFFCFCFB),
    surface2: Color(0xFFEDECE8),
    ink: Color(0xFF0E1417),
    muted: Color(0xFF52585E),
    line: Color(0xFFDEDCD6),
    accent: Color(0xFFF2660C),
    accentSoft: Color(0xFFFDECDD),
    accentInk: Color(0xFFA4460B),
    onAccent: Color(0xFF2A1305),
    green: Color(0xFF0F7A48),
    greenSoft: Color(0xFFE7F8EF),
    deal: Color(0xFFD1201A),
    dealSoft: Color(0xFFFDECEB),
    pop: Color(0xFFFFC531),
    popInk: Color(0xFF6B4700),
    blue: Color(0xFF2B5F8C),
    onGreen: Color(0xFFFFFFFF),
    onDeal: Color(0xFFFFFFFF),
    onMedia: Color(0xFFFFFFFF),
    scrim: Color(0xFF06080A),
  );

  static const dark = AppColors(
    bg: Color(0xFF0F1215),
    surface: Color(0xFF171B1F),
    surface2: Color(0xFF21262B),
    ink: Color(0xFFF2F5F4),
    muted: Color(0xFF97A0A6),
    line: Color(0xFF2A3036),
    accent: Color(0xFFFF8534),
    accentSoft: Color(0xB34A2810),
    accentInk: Color(0xFFFFA060),
    onAccent: Color(0xFF2A1305),
    green: Color(0xFF2ED47F),
    greenSoft: Color(0xB3173D2B),
    deal: Color(0xFFFF5C4D),
    dealSoft: Color(0xB34A1B18),
    pop: Color(0xFFFFCE5C),
    popInk: Color(0xFF4A3000),
    blue: Color(0xFF77B0E0),
    onGreen: Color(0xFF0F1215),
    onDeal: Color(0xFF0F1215),
    onMedia: Color(0xFFFFFFFF),
    scrim: Color(0xFF06080A),
  );

  /// This palette with a running festival's accent. Success, error, veg marks and
  /// everything else stay as they are.
  AppColors withFestival(FestivalPalette p) => AppColors(
        bg: bg,
        surface: surface,
        surface2: surface2,
        ink: ink,
        muted: muted,
        line: line,
        accent: p.accent,
        accentSoft: p.accentSoft,
        accentInk: p.accentInk,
        onAccent: p.onAccent,
        green: green,
        greenSoft: greenSoft,
        deal: deal,
        dealSoft: dealSoft,
        pop: pop,
        popInk: popInk,
        blue: blue,
        onGreen: onGreen,
        onDeal: onDeal,
        onMedia: onMedia,
        scrim: scrim,
      );

  @override
  AppColors copyWith() => this;

  @override
  AppColors lerp(AppColors? other, double t) => t < 0.5 ? this : (other ?? this);
}

extension AppColorsX on BuildContext {
  AppColors get colors => Theme.of(this).extension<AppColors>()!;
}

/// `--radius-block` 0.875rem and `--radius-sheet` 1.25rem.
const radiusBlock = 14.0;
const radiusSheet = 20.0;

/// JetBrains Mono, for numbers (`.text-data`).
TextStyle dataStyle(BuildContext context, {double size = 14, FontWeight weight = FontWeight.w600}) =>
    monoStyle(fontSize: size, fontWeight: weight, color: context.colors.ink);

bool _off(Set<WidgetState> s) => !s.contains(WidgetState.selected) && !s.contains(WidgetState.disabled);

/// [festival]: the running festival's colours for this brightness; null is the normal look.
ThemeData buildTheme(Brightness brightness, [FestivalPalette? festival]) {
  final base0 = brightness == Brightness.light ? AppColors.light : AppColors.dark;
  final c = festival == null ? base0 : base0.withFestival(festival);
  final scheme = ColorScheme.fromSeed(
    seedColor: c.accent,
    brightness: brightness,
  ).copyWith(
    primary: c.accent,
    onPrimary: c.onAccent,
    surface: c.surface,
    onSurface: c.ink,
    error: c.deal,
    outline: c.line,
  );
  final base = ThemeData(
    brightness: brightness,
    colorScheme: scheme,
    useMaterial3: true,
    fontFamily: interFamily,
  );
  final text = base.textTheme.apply(bodyColor: c.ink, displayColor: c.ink);

  return base.copyWith(
    extensions: [c],
    scaffoldBackgroundColor: c.bg,
    textTheme: text.copyWith(
      // `.text-heading` 20/800 and `.text-display` 800 with tight tracking.
      headlineSmall: text.headlineSmall?.copyWith(fontWeight: FontWeight.w800, letterSpacing: -0.4),
      titleLarge: text.titleLarge?.copyWith(fontSize: 20, fontWeight: FontWeight.w800, letterSpacing: -0.3),
      // Material spaces its body text out by up to half a pixel a letter. The website
      // doesn't, and on a 360 px phone it is what cuts a line that would have fitted.
      titleMedium: text.titleMedium?.copyWith(fontWeight: FontWeight.w700, letterSpacing: 0),
      titleSmall: text.titleSmall?.copyWith(letterSpacing: 0),
      bodyLarge: text.bodyLarge?.copyWith(fontSize: 15, letterSpacing: 0),
      bodyMedium: text.bodyMedium?.copyWith(letterSpacing: 0),
      bodySmall: text.bodySmall?.copyWith(letterSpacing: 0),
      labelLarge: text.labelLarge?.copyWith(letterSpacing: 0),
      labelMedium: text.labelMedium?.copyWith(letterSpacing: 0),
      // Group labels and column heads: sentence case, untracked, a step
      // below body. Never set in capitals.
      labelSmall: text.labelSmall?.copyWith(
        fontSize: 12.5,
        fontWeight: FontWeight.w700,
        letterSpacing: 0,
        color: c.muted,
      ),
    ),
    appBarTheme: AppBarTheme(
      backgroundColor: c.bg,
      foregroundColor: c.ink,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      titleTextStyle: interStyle(fontSize: 18, fontWeight: FontWeight.w800, color: c.ink),
    ),
    cardTheme: CardThemeData(
      color: c.surface,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(radiusBlock),
        side: BorderSide(color: c.line),
      ),
    ),
    dividerTheme: DividerThemeData(color: c.line, space: 1, thickness: 1),
    // Off is grey, not a pale orange that reads as "on, but locked".
    switchTheme: SwitchThemeData(
      trackColor: WidgetStateProperty.resolveWith((s) => _off(s) ? c.surface2 : null),
      thumbColor: WidgetStateProperty.resolveWith((s) => _off(s) ? c.muted : null),
      trackOutlineColor: WidgetStateProperty.resolveWith((s) => _off(s) ? c.muted : null),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: c.accent,
        foregroundColor: c.onAccent,
        disabledBackgroundColor: c.surface2,
        disabledForegroundColor: c.muted,
        minimumSize: const Size(48, 52),
        textStyle: interStyle(fontSize: 16, fontWeight: FontWeight.w800),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radiusBlock)),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: c.ink,
        minimumSize: const Size(48, 48),
        side: BorderSide(color: c.line),
        textStyle: interStyle(fontSize: 15, fontWeight: FontWeight.w700),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radiusBlock)),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        foregroundColor: c.accentInk,
        textStyle: interStyle(fontWeight: FontWeight.w700),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: c.surface,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      hintStyle: TextStyle(color: c.muted),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(radiusBlock),
        borderSide: BorderSide(color: c.line),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(radiusBlock),
        borderSide: BorderSide(color: c.line),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(radiusBlock),
        borderSide: BorderSide(color: c.accent, width: 1.6),
      ),
    ),
    chipTheme: base.chipTheme.copyWith(
      backgroundColor: c.surface,
      selectedColor: c.accentSoft,
      side: BorderSide(color: c.line),
      labelStyle: interStyle(fontSize: 13, fontWeight: FontWeight.w600, color: c.ink),
      shape: const StadiumBorder(),
    ),
    bottomSheetTheme: BottomSheetThemeData(
      backgroundColor: c.surface,
      modalBackgroundColor: c.surface,
      showDragHandle: true,
      dragHandleColor: c.muted.withValues(alpha: .45),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(radiusSheet)),
      ),
    ),
    floatingActionButtonTheme: FloatingActionButtonThemeData(
      backgroundColor: c.accent,
      foregroundColor: c.onAccent,
      extendedTextStyle: interStyle(fontSize: 15, fontWeight: FontWeight.w800),
    ),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: c.surface,
      indicatorColor: c.accentSoft,
      surfaceTintColor: Colors.transparent,
      height: 66,
      labelTextStyle: WidgetStateProperty.resolveWith(
        (s) => interStyle(
          fontSize: 11.5,
          fontWeight: s.contains(WidgetState.selected) ? FontWeight.w800 : FontWeight.w600,
          color: s.contains(WidgetState.selected) ? c.accentInk : c.muted,
        ),
      ),
      iconTheme: WidgetStateProperty.resolveWith(
        (s) => IconThemeData(color: s.contains(WidgetState.selected) ? c.accentInk : c.muted),
      ),
    ),
    snackBarTheme: SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      backgroundColor: c.ink,
      contentTextStyle: interStyle(color: c.bg, fontWeight: FontWeight.w600),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
    ),
  );
}
