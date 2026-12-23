import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

/// Lets the app's own background run behind the phone's status bar and the
/// home-gesture strip, with icons that stay readable on it.
///
/// Android 15 and newer always draw this way. Older phones painted a grey band
/// at the top and a black strip at the bottom instead, so this gives every
/// phone the same look. Put it once, in the app's `builder`.
///
/// A phone with the three-button bar (back, home, recents) is different: its
/// buttons are 48 high and would lie on top of a sheet's own button. There the
/// whole app ends above them, so no page or sheet has to think about it.
class SystemBars extends StatefulWidget {
  const SystemBars({super.key, required this.child});

  final Widget child;

  /// The gesture strip is 16 to 32 high, the button bar 48.
  static const buttonBarHeight = 40.0;

  /// The bar style for a page of this brightness.
  static SystemUiOverlayStyle styleFor(Brightness page) {
    final icons = page == Brightness.dark ? Brightness.light : Brightness.dark;
    return SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      statusBarIconBrightness: icons,
      statusBarBrightness: page,
      systemNavigationBarColor: Colors.transparent,
      systemNavigationBarDividerColor: Colors.transparent,
      systemNavigationBarIconBrightness: icons,
      systemNavigationBarContrastEnforced: false,
      systemStatusBarContrastEnforced: false,
    );
  }

  @override
  State<SystemBars> createState() => _SystemBarsState();
}

class _SystemBarsState extends State<SystemBars> {
  @override
  void initState() {
    super.initState();
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final media = MediaQuery.of(context);
    final bar = media.viewPadding.bottom;
    // One tree for both, so switching the phone's setting keeps the app's state.
    final cut = bar >= SystemBars.buttonBarHeight ? bar : 0.0;
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemBars.styleFor(theme.brightness),
      child: ColoredBox(
        color: theme.colorScheme.surface,
        child: Padding(
          padding: EdgeInsets.only(bottom: cut),
          child: MediaQuery(
            data: cut == 0
                ? media
                : media.copyWith(
                    size: Size(media.size.width, media.size.height - cut),
                    padding: media.padding.copyWith(bottom: 0),
                    viewPadding: media.viewPadding.copyWith(bottom: 0),
                    // The keyboard is measured from the bottom of the screen.
                    viewInsets: media.viewInsets.copyWith(bottom: math.max(0, media.viewInsets.bottom - cut)),
                  ),
            child: widget.child,
          ),
        ),
      ),
    );
  }
}

/// The space a bottom sheet leaves under its last button: the keyboard while it is
/// open, otherwise the phone's gesture strip. Not for use inside a [SafeArea],
/// which already leaves the strip free.
double sheetInset(BuildContext context) => MediaQuery.viewInsetsOf(context).bottom + MediaQuery.paddingOf(context).bottom;
