import 'package:flutter/foundation.dart';
import 'package:flutter/painting.dart';
import 'package:flutter/services.dart';

/// Deligro's two typefaces, carried inside the app: right from the first screen,
/// with no connection, and in true weights rather than a thickened regular.
const interFamily = 'packages/deligro_motion/Inter';
const monoFamily = 'packages/deligro_motion/JetBrainsMono';

TextStyle interStyle({
  double? fontSize,
  FontWeight? fontWeight,
  Color? color,
  double? height,
  double? letterSpacing,
  TextDecoration? decoration,
}) =>
    TextStyle(
      fontFamily: interFamily,
      fontSize: fontSize,
      fontWeight: fontWeight,
      color: color,
      height: height,
      letterSpacing: letterSpacing,
      decoration: decoration,
    );

TextStyle monoStyle({
  double? fontSize,
  FontWeight? fontWeight,
  Color? color,
  double? height,
  double? letterSpacing,
}) =>
    TextStyle(
      fontFamily: monoFamily,
      fontFamilyFallback: const [interFamily],
      fontSize: fontSize,
      fontWeight: fontWeight,
      color: color,
      height: height,
      letterSpacing: letterSpacing,
    );

/// The fonts' licence, shown on Android's open-source licences page.
void registerFontLicences() => LicenseRegistry.addLicense(() async* {
      for (final name in ['Inter', 'JetBrainsMono', 'Baloo2']) {
        yield LicenseEntryWithLineBreaks(
          [name],
          await rootBundle.loadString('packages/deligro_motion/fonts/OFL-$name.txt'),
        );
      }
    });
