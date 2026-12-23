import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';

/// The one set of timings. Fast enough that nobody waits for them.
abstract final class Motion {
  static const quick = Duration(milliseconds: 120);
  static const normal = Duration(milliseconds: 220);
  static const curve = Curves.easeOutCubic;

  /// The phone's "remove animations" setting.
  static bool off(BuildContext context) => MediaQuery.maybeDisableAnimationsOf(context) ?? false;
}

/// Fades its child in and lifts it a few pixels, once, when it first appears.
/// Give list items their [index]: each starts a little after the one before, and
/// from the ninth on they simply appear, so scrolling never waits.
///
/// The child is laid out, tappable and readable by a screen reader from the
/// first frame.
class FadeRise extends StatefulWidget {
  const FadeRise({super.key, required this.child, this.index = 0, this.rise = 12});
  final Widget child;
  final int index;
  final double rise;

  @override
  State<FadeRise> createState() => _FadeRiseState();
}

class _FadeRiseState extends State<FadeRise> with SingleTickerProviderStateMixin {
  static const _step = 35;
  AnimationController? _c;
  Animation<double>? _a;
  bool _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    if (widget.index > 7 || Motion.off(context)) return;
    final wait = _step * widget.index;
    final total = wait + Motion.normal.inMilliseconds;
    final c = AnimationController(vsync: this, duration: Duration(milliseconds: total))..forward();
    _c = c;
    _a = CurvedAnimation(parent: c, curve: Interval(wait / total, 1, curve: Motion.curve));
  }

  @override
  void dispose() {
    _c?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final a = _a;
    if (a == null) return widget.child;
    return FadeTransition(
      opacity: a,
      alwaysIncludeSemantics: true,
      child: AnimatedBuilder(
        animation: a,
        builder: (_, child) => Transform.translate(
          offset: Offset(0, widget.rise * (1 - a.value)),
          transformHitTests: false,
          child: child,
        ),
        child: widget.child,
      ),
    );
  }
}

/// Shrinks slightly while a finger is on it. Only watches the pointer: the
/// child keeps its own InkWell or GestureDetector, so taps are never swallowed.
class PressScale extends StatefulWidget {
  const PressScale({super.key, required this.child, this.scale = .97, this.enabled = true});
  final Widget child;
  final double scale;
  final bool enabled;

  @override
  State<PressScale> createState() => _PressScaleState();
}

class _PressScaleState extends State<PressScale> {
  bool _down = false;
  Offset _start = Offset.zero;

  void _set(bool v) {
    if (_down != v) setState(() => _down = v);
  }

  @override
  Widget build(BuildContext context) {
    if (!widget.enabled || Motion.off(context)) return widget.child;
    return Listener(
      onPointerDown: (e) {
        _start = e.position;
        _set(true);
      },
      // The finger is scrolling, not pressing.
      onPointerMove: (e) {
        if ((e.position - _start).distance > kTouchSlop) _set(false);
      },
      onPointerUp: (_) => _set(false),
      onPointerCancel: (_) => _set(false),
      child: AnimatedScale(
        scale: _down ? widget.scale : 1,
        duration: Motion.quick,
        curve: Motion.curve,
        child: widget.child,
      ),
    );
  }
}

/// Cross-fades when [value] changes: a status word, a stepper's number, a
/// skeleton giving way to its list. No movement on the first build.
class SwapFade extends StatelessWidget {
  const SwapFade({super.key, required this.value, required this.child, this.alignment = Alignment.center});
  final Object? value;
  final Widget child;
  final AlignmentGeometry alignment;

  @override
  Widget build(BuildContext context) => AnimatedSwitcher(
        duration: Motion.off(context) ? Duration.zero : Motion.normal,
        switchInCurve: Motion.curve,
        switchOutCurve: Curves.easeInCubic,
        layoutBuilder: (current, previous) => Stack(
          alignment: alignment,
          children: [...previous, if (current != null) current],
        ),
        child: KeyedSubtree(key: ValueKey(value), child: child),
      );
}

/// Opens and closes a strip or notice instead of making the screen jump.
class SoftReveal extends StatelessWidget {
  const SoftReveal({super.key, required this.child, this.alignment = Alignment.topCenter});
  final Widget child;
  final AlignmentGeometry alignment;

  @override
  Widget build(BuildContext context) => Motion.off(context)
      ? child
      : AnimatedSize(duration: Motion.normal, curve: Motion.curve, alignment: alignment, child: child);
}
