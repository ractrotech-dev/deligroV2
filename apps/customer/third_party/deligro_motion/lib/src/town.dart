import 'dart:math' as math;

import 'package:flutter/material.dart';

import 'festival.dart';
import 'motif.dart';

part 'town_scenes.g.dart';

/// "Our town": one small town, dressed for each festival. The pictures are drawn
/// by art/town.js and have a clear sky; the sky itself is painted here.
@immutable
class TownScene {
  const TownScene._(this.key, {required this.sky, required this.ink, required this.night});

  final String key;

  /// Top to bottom.
  final List<Color> sky;

  /// Words on the sky.
  final Color ink;
  final bool night;

  /// Every festival with a drawing of its own.
  static Iterable<String> get keys => _scenes.keys;

  /// A festival made by hand in the Developer panel, or one this version doesn't
  /// know, gets the plain town under the colours chosen for its greeting.
  static TownScene of(Festival f, Brightness b) {
    final own = f.key == _custom ? null : _scenes[f.key];
    if (own != null) return own;
    final p = f.palette(b);
    return TownScene._(
      _custom,
      sky: [p.bannerFrom, p.bannerTo],
      ink: p.onBanner,
      night: p.onBanner.computeLuminance() > .5,
    );
  }

  static const _custom = 'custom';

  LinearGradient get gradient => LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: sky);

  AssetImage get _still => AssetImage('assets/town/$key.webp', package: _package);
  AssetImage get _glow => AssetImage('assets/town/${key}_glow.webp', package: _package);
  AssetImage get _rider => AssetImage(
        'assets/town/rider_${key == 'monsoon' ? 'wet' : night ? 'night' : 'day'}.webp',
        package: _package,
      );
}

const _package = 'deligro_motion';

/// Words of the greeting: Baloo 2, the typeface of shop boards.
const _boardFont = 'packages/deligro_motion/Baloo2';

TextStyle _board(double size, Color ink) =>
    TextStyle(fontFamily: _boardFont, fontWeight: FontWeight.w800, fontSize: size, height: 1.1, color: ink);

/// The drawing's own size; everything in it is placed in these units.
const _w = 360.0, _h = 270.0;

/// The houses, at the bottom of whatever space this gets. What doesn't fit is
/// cut off at the top, where there is only sky.
class _Town extends StatelessWidget {
  const _Town(this.festival, this.scene, {required this.scale, this.arrive, this.glow});

  final Festival festival;
  final TownScene scene;
  final double scale;

  /// 0 the rider is still out of sight, 1 at the shop.
  final Animation<double>? arrive;
  final Animation<double>? glow;

  @override
  Widget build(BuildContext context) {
    Widget layer(AssetImage image) => Image(
          image: image,
          height: _h * scale,
          fit: BoxFit.fitHeight,
          // A wide screen gets a longer street rather than a taller town.
          repeat: ImageRepeat.repeatX,
          gaplessPlayback: true,
        );
    final rider = Image(image: scene._rider, width: 76 * scale, gaplessPlayback: true);
    return ExcludeSemantics(
      child: LayoutBuilder(
        builder: (context, box) {
          final left = (box.maxWidth - _w * scale) / 2;
          Widget at(double x, double y, Widget child) => Positioned(left: left + x * scale, top: y * scale, child: child);
          return OverflowBox(
            alignment: Alignment.bottomCenter,
            minHeight: _h * scale,
            maxHeight: _h * scale,
            child: Stack(
              children: [
                Positioned.fill(child: layer(scene._still)),
                Positioned.fill(child: glow == null ? layer(scene._glow) : FadeTransition(opacity: glow!, child: layer(scene._glow))),
                if (scene.key == 'new-year')
                  at(
                    178,
                    154,
                    SizedBox(
                      width: 76 * scale,
                      height: 22 * scale,
                      child: Center(
                        child: Text(
                          // The year it leads into, whichever side of midnight it is.
                          '${festival.endsAt.add(const Duration(days: 31)).year}',
                          textScaler: TextScaler.noScaling,
                          style: _board(17 * scale, const Color(0xFFFFD98A)),
                        ),
                      ),
                    ),
                  ),
                if (scene.key == TownScene._custom)
                  at(294, 110, CustomPaint(size: Size.square(20 * scale), painter: MotifPainter(festival.motif, scene.sky.first))),
                if (arrive == null)
                  at(134, 216, rider)
                else
                  AnimatedBuilder(
                    animation: arrive!,
                    child: rider,
                    builder: (_, child) => at(134 - (1 - arrive!.value) * 230, 216, child!),
                  ),
              ],
            ),
          );
        },
      ),
    );
  }
}

/// The customer's Home during a festival: [above] (a live order, the weather), the
/// greeting, and the town with our rider coming in. It moves for a few seconds
/// once [play] is true, then stands still; with less motion asked for, it never moves.
class TownHeader extends StatefulWidget {
  const TownHeader(this.festival, {super.key, required this.play, required this.onClose, this.above});

  final Festival festival;
  final bool play;
  final VoidCallback onClose;
  final Widget? above;

  @override
  State<TownHeader> createState() => _TownHeaderState();
}

class _TownHeaderState extends State<TownHeader> with SingleTickerProviderStateMixin {
  static const _seconds = 15;
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(seconds: _seconds));
  late final Animation<double> _arrive = CurvedAnimation(parent: _c, curve: const Interval(.02, .34, curve: Curves.easeOutCubic));
  late final Animation<double> _glow = _c.drive(Animatable.fromCallback((t) => .7 + .3 * math.cos(t * 2 * math.pi * 6)));

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _start();
  }

  @override
  void didUpdateWidget(TownHeader old) {
    super.didUpdateWidget(old);
    _start();
  }

  void _start() {
    if (MediaQuery.disableAnimationsOf(context)) {
      _c.value = 1;
    } else if (widget.play && _c.value == 0 && !_c.isAnimating) {
      _c.forward();
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final f = widget.festival;
    final scene = TownScene.of(f, Theme.of(context).brightness);
    return LayoutBuilder(
      builder: (context, box) {
        final scale = math.min(box.maxWidth, 480) / _w;
        return ClipRect(
          child: DecoratedBox(
            decoration: BoxDecoration(gradient: scene.gradient),
            child: Stack(
              children: [
                Positioned.fill(child: RepaintBoundary(child: _Town(f, scene, scale: scale, arrive: _arrive, glow: _glow))),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (widget.above != null) widget.above!,
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Expanded(
                          child: Padding(
                            padding: const EdgeInsets.fromLTRB(16, 10, 0, 0),
                            child: MergeSemantics(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  // One line, like a shop board: a long greeting gets smaller.
                                  FittedBox(fit: BoxFit.scaleDown, child: Text(f.title, maxLines: 1, style: _board(30, scene.ink))),
                                  if (f.subtitle.isNotEmpty)
                                    Text(
                                      f.subtitle,
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                                            fontSize: 13.5,
                                            height: 1.3,
                                            fontWeight: FontWeight.w500,
                                            color: scene.ink,
                                          ),
                                    ),
                                ],
                              ),
                            ),
                          ),
                        ),
                        IconButton(
                          onPressed: widget.onClose,
                          tooltip: 'Close greeting',
                          icon: Icon(Icons.close_rounded, size: 20, color: scene.ink),
                        ),
                      ],
                    ),
                    // Clear of the roofs and what flies over them.
                    SizedBox(height: 144 * scale),
                  ],
                ),
              ],
            ),
          ),
        );
      },
    );
  }
}

/// The greeting in the partner, rider and manager apps: one slim strip, with the
/// town at the end the words never reach. It doesn't move.
class FestivalBanner extends StatelessWidget {
  const FestivalBanner(this.festival, {super.key, this.radius = 14});

  final Festival festival;
  final double radius;

  static const _scale = .52, _shown = 160.0;

  @override
  Widget build(BuildContext context) {
    if (festival.title.isEmpty) return const SizedBox.shrink();
    final scene = TownScene.of(festival, Theme.of(context).brightness);
    return Semantics(
      container: true,
      child: ClipRRect(
        borderRadius: BorderRadius.circular(radius),
        child: DecoratedBox(
          decoration: BoxDecoration(gradient: scene.gradient),
          child: Stack(
            children: [
              Positioned(
                right: 0,
                top: 0,
                bottom: 0,
                width: _shown,
                child: ShaderMask(
                  blendMode: BlendMode.dstIn,
                  shaderCallback: const LinearGradient(colors: [Color(0x00000000), Color(0xFF000000)], stops: [0, .3]).createShader,
                  child: ClipRect(
                    child: OverflowBox(
                      alignment: Alignment.bottomRight,
                      minWidth: _w * _scale,
                      maxWidth: _w * _scale,
                      child: _Town(festival, scene, scale: _scale),
                    ),
                  ),
                ),
              ),
              ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 62),
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 8, _shown - 12, 8),
                  child: Align(
                    alignment: Alignment.centerLeft,
                    heightFactor: 1,
                    child: Text(festival.title, maxLines: 2, overflow: TextOverflow.ellipsis, style: _board(18, scene.ink)),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
