import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:otopiyasa/models/damage_report.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/fit_words.dart';

/// Üstten görünüşlü araç: her parça kendi durumunun rengini alır, dokunulmamış parçalar metal gri kalır, lokal boya taralı çizilir.
/// İlan sayfasındaki hasar şeması ve tahmin formundaki parça seçici bunu kullanır.
///
/// Yollar web'deki src/lib/car-panels.ts ile birebir aynıdır (car-panels.test.ts denetler): 340 × 420'lik alan, araç ekseni x = 170,
/// yalnız mutlak M, L, C ve Z komutu. Sağ taraf ayrı yazılmaz, sol parçanın eksene göre aynasıdır.

const double _axis = 170;
const double _viewW = 340;

/// Yan etiket sütununun genişliği (çizim genişliğinin oranı).
const double _labelColumn = 0.29;

typedef _Panel = ({String id, String path, Offset pin});

const List<_Panel> _center = [
  (id: 'on_tampon', path: 'M170 60 C150 60 134 63 127 71 C125 73.4 123.8 76 123 79 C128 77.4 134 77.8 140 80 C146 75 156 73 170 73 C184 73 194 75 200 80 C206 77.8 212 77.4 217 79 C216.2 76 215 73.4 213 71 C206 63 190 60 170 60 Z', pin: Offset(170, 66.5)),
  (id: 'kaput', path: 'M170 75.5 C156 75.5 147 77.4 141.6 82.4 C139.4 97 138.4 112 138.4 125.6 C138.4 128.8 139.4 130.2 142 129.4 C150 127 160 126 170 126 C180 126 190 127 198 129.4 C200.6 130.2 201.6 128.8 201.6 125.6 C201.6 112 200.6 97 198.4 82.4 C193 77.4 184 75.5 170 75.5 Z', pin: Offset(170, 102)),
  (id: 'tavan', path: 'M170 161 C163 161 156.5 161.4 151.5 162 C149.5 162.3 148.5 163.5 148.5 165.5 L148.5 236 C148.5 238 149.5 239 151.5 239.3 C157 240.2 163 240.5 170 240.5 C177 240.5 183 240.2 188.5 239.3 C190.5 239 191.5 238 191.5 236 L191.5 165.5 C191.5 163.5 190.5 162.3 188.5 162 C183.5 161.4 177 161 170 161 Z', pin: Offset(170, 200)),
  (id: 'bagaj', path: 'M170 266 C160 266 151.5 265.4 144.5 264 C142.8 263.7 142 264.5 142 266.3 C141.6 284 141.8 302 143 320 C143.3 323 144.5 324.5 147 325 C154 326.5 162 327 170 327 C178 327 186 326.5 193 325 C195.5 324.5 196.7 323 197 320 C198.2 302 198.4 284 198 266.3 C198 264.5 197.2 263.7 195.5 264 C188.5 265.4 180 266 170 266 Z', pin: Offset(170, 298)),
  (id: 'arka_tampon', path: 'M170 329.5 C160 329.5 151 329 144 327.4 C138 330.6 129 330.6 123.4 326.6 C125 334 129 339 136 341.5 C146 345 158 346 170 346 C182 346 194 345 204 341.5 C211 339 215 334 216.6 326.6 C211 330.6 202 330.6 196 327.4 C189 329 180 329.5 170 329.5 Z', pin: Offset(170, 338)),
];

const List<_Panel> _left = [
  (id: 'sol_on_camurluk', path: 'M139.2 82.6 C132 79.6 125.4 80.6 122.8 86 C119.4 96 117.8 110 117 124 L116.4 144.6 C116.4 146.4 117.4 147 119 147 L133 147 C134.6 147 135.3 146.2 135.4 144.6 L136 131 C135.6 114 137 97 139.2 82.6 Z', pin: Offset(127, 112)),
  (id: 'sol_on_kapi', path: 'M119 149.5 L133.6 149.5 C135.3 149.5 136 150.4 135.9 152 C135.3 167 135.3 182 135.8 196 C135.9 197.6 135 198.5 133.5 198.5 L118.5 198.5 C117 198.5 116.2 197.6 116.2 196 L116.4 152 C116.4 150.4 117.4 149.5 119 149.5 Z', pin: Offset(126, 176)),
  (id: 'sol_arka_kapi', path: 'M118.5 201 L133.5 201 C135 201 135.9 202 135.9 203.5 C136 216 136.3 229 137 240.6 C137.2 244 136.4 246.4 134.4 248.6 C131.8 251.4 128 252 124 252 L118.8 252 C117.2 252 116.4 251 116.4 249.5 L116.2 203.5 C116.2 202 117 201 118.5 201 Z', pin: Offset(126, 226)),
  (id: 'sol_arka_camurluk', path: 'M119 254.5 L125 254.5 C130 254.3 134.4 253 137.4 249 C138.6 256 139.4 262 139.6 268 C139 286 139.2 304 140.6 322 C135.4 325.4 128 325.2 122.8 321.4 C120.4 312 118 296 117 280 L116.8 257 C116.8 255.3 117.6 254.5 119 254.5 Z', pin: Offset(128, 288)),
  (id: 'sol_ayna', path: 'M115.6 152 C110 148.4 103.6 149.6 102.8 154.2 C102.2 158.4 106 160.8 111 159.8 C113.8 159.2 115.4 157.8 115.6 156 Z', pin: Offset(109, 155)),
];

const _body = 'M170 58.5 C149 58.5 132.6 61.8 125.8 70 C119.4 78 117.2 92 116 106 C115 120 114.8 132 114.8 146 L114.8 262 C114.8 280 116 296 118 310 C120.4 327 125 337.4 135.4 342.8 C145.6 346.6 158 347.5 170 347.5 C182 347.5 194.4 346.6 204.6 342.8 C215 337.4 219.6 327 222 310 C224 296 225.2 280 225.2 262 L225.2 146 C225.2 132 225 120 224 106 C222.8 92 220.6 78 214.2 70 C207.4 61.8 191 58.5 170 58.5 Z';

const _glassCenter = [
  'M170 128.5 C160 128.5 150.5 129.5 143 132 C141 132.7 140.4 134 141 136 L147.6 156.5 C148.3 158.6 149.6 159.3 151.6 159 C157 158.2 163 158 170 158 C177 158 183 158.2 188.4 159 C190.4 159.3 191.7 158.6 192.4 156.5 L199 136 C199.6 134 199 132.7 197 132 C189.5 129.5 180 128.5 170 128.5 Z',
  'M170 243 C163 243 157 242.7 151.5 242 C149.6 241.8 148.4 242.5 147.7 244.3 L143 257 C142.2 259.3 143 260.8 145.2 261.3 C153 263 161 263.6 170 263.6 C179 263.6 187 263 194.8 261.3 C197 260.8 197.8 259.3 197 257 L192.3 244.3 C191.6 242.5 190.4 241.8 188.5 242 C183 242.7 177 243 170 243 Z',
];

const _glassLeft = [
  'M139 134 C137.8 155 137.8 178 138.2 198 L146 198 L146 163 C146 161 145.7 160 145 158 Z',
  'M138.3 201 C138.5 216 139 232 140.5 250 L145.2 243 C145.8 241.5 146 240 146 238 L146 201 Z',
];

const _headlight = 'M123.6 84.6 C124.6 80.6 130 79.4 138.4 82 C135.6 84.6 132 86.4 128.6 90.6 C126.6 92.6 122.8 89.6 123.6 84.6 Z';
const _taillight = 'M121.6 314 C125.6 318.6 133 320 140.2 317.4 L140.6 322 C135.4 325.4 128 325.2 122.8 321.4 Z';

const _creasesLeft = [
  'M152 80 C149.6 94 149 110 149.6 124',
  'M150.6 268 C150 286 150.4 304 152 322',
  'M155 166 L155 235',
];

const _wheels = [Offset(111.5, 94), Offset(219.5, 94), Offset(111.5, 271), Offset(219.5, 271)];

Path _parse(String d) {
  final path = Path();
  for (final m in RegExp('([MLCZ])([^MLCZ]*)').allMatches(d)) {
    final n = [for (final t in m[2]!.trim().split(RegExp(r'\s+'))) if (t.isNotEmpty) double.parse(t)];
    switch (m[1]) {
      case 'M':
        path.moveTo(n[0], n[1]);
      case 'L':
        path.lineTo(n[0], n[1]);
      case 'C':
        for (var i = 0; i + 5 < n.length; i += 6) {
          path.cubicTo(n[i], n[i + 1], n[i + 2], n[i + 3], n[i + 4], n[i + 5]);
        }
      case 'Z':
        path.close();
    }
  }
  return path;
}

/// x → 340 − x.
final _mirrorMatrix = (Matrix4.identity()
      ..setEntry(0, 0, -1)
      ..setEntry(0, 3, _axis * 2))
    .storage;

Path _mirror(Path path) => path.transform(_mirrorMatrix);

class CarPanel {
  CarPanel._(this.id, this.path, this.pin);

  final String id;
  final Path path;

  /// Etiket çizgisinin parçadaki ucu.
  final Offset pin;
}

/// Bütün parçalar: ortadakiler, sol taraf ve onun aynası olan sağ taraf ("sol_" kimlikleri sağda "sag_" olur).
final List<CarPanel> carPanels = [
  for (final p in _center) CarPanel._(p.id, _parse(p.path), p.pin),
  for (final p in _left) CarPanel._(p.id, _parse(p.path), p.pin),
  for (final p in _left) CarPanel._(p.id.replaceFirst('sol_', 'sag_'), _mirror(_parse(p.path)), Offset(_axis * 2 - p.pin.dx, p.pin.dy)),
];

final Map<String, CarPanel> _byId = {for (final p in carPanels) p.id: p};

final _bodyPath = _parse(_body);
final _glassPaths = [
  for (final d in _glassCenter) _parse(d),
  for (final d in _glassLeft) ...[_parse(d), _mirror(_parse(d))],
];
final _headlights = [_parse(_headlight), _mirror(_parse(_headlight))];
final _taillights = [_parse(_taillight), _mirror(_parse(_taillight))];
final _creases = [
  for (final d in _creasesLeft) ...[_parse(d), _mirror(_parse(d))],
];

/// Durum renkleri web ile aynı (PANEL_TONE); orijinal parçanın rengi yoktur.
const Map<PanelState, Color> panelTone = {
  PanelState.degisen: Color(0xFFF4506A),
  PanelState.boyali: Color(0xFFF5A524),
  PanelState.lokal: Color(0xFF4CB8F5),
};

/// Aynı durumların yazıda okunan tonları.
Color panelTextColor(BuildContext context, PanelState state) {
  final dark = Theme.of(context).brightness == Brightness.dark;
  return switch (state) {
    PanelState.degisen => dark ? const Color(0xFFFB7185) : const Color(0xFFCF2F4B),
    PanelState.boyali => dark ? const Color(0xFFF5B04A) : const Color(0xFF9A6206),
    PanelState.lokal => dark ? const Color(0xFF6CC5F7) : const Color(0xFF0B6FA8),
    PanelState.orijinal => AppColors.of(context).muted,
  };
}

/// Durum örneği: şemadaki dolgunun aynısı (lokal boya taralı).
class PanelSwatch extends StatelessWidget {
  const PanelSwatch(this.state, {super.key, this.size = 22});

  final PanelState state;
  final double size;

  @override
  Widget build(BuildContext context) => CustomPaint(size: Size.square(size), painter: _SwatchPainter(state));
}

class _SwatchPainter extends CustomPainter {
  _SwatchPainter(this.state);

  final PanelState state;

  @override
  void paint(Canvas canvas, Size size) {
    final box = RRect.fromRectAndRadius((Offset.zero & size).deflate(0.5), Radius.circular(size.width * 0.24));
    final path = Path()..addRRect(box);
    final tone = panelTone[state] ?? const Color(0xFF6B7280);
    if (state == PanelState.lokal) {
      _hatch(canvas, path, tone);
    } else {
      canvas.drawPath(path, Paint()..color = tone.withValues(alpha: 0.85));
    }
    canvas.drawRRect(
        box,
        Paint()
          ..style = PaintingStyle.stroke
          ..color = tone);
  }

  @override
  bool shouldRepaint(_SwatchPainter old) => old.state != state;
}

/// 45° tarama: parçanın yalnız bir bölümünün boyandığı renk bilinmeden de anlaşılır.
void _hatch(Canvas canvas, Path path, Color tone) {
  final b = path.getBounds();
  canvas
    ..save()
    ..clipPath(path)
    ..drawPath(path, Paint()..color = tone.withValues(alpha: 0.26));
  final line = Paint()
    ..color = tone.withValues(alpha: 0.8)
    ..strokeWidth = 2.2;
  for (var x = b.left - b.height; x < b.right; x += 7.07) {
    canvas.drawLine(Offset(x, b.top), Offset(x + b.height, b.bottom), line);
  }
  canvas.restore();
}

enum PanelSide { left, right, top, bottom }

class PanelLabel {
  const PanelLabel({required this.id, required this.name, required this.state, required this.side, required this.y});

  final String id;
  final String name;
  final PanelState state;
  final PanelSide side;

  /// Etiketin ortası (çizim birimi).
  final double y;

  /// Çizginin etiketten çıktığı nokta.
  Offset get _edge => switch (side) {
        PanelSide.left => Offset(_viewW * _labelColumn, y),
        PanelSide.right => Offset(_viewW * (1 - _labelColumn), y),
        PanelSide.top => Offset(_axis, y + 16),
        PanelSide.bottom => Offset(_axis, y - 16),
      };
}

/// İşaretli parçaların etiketlerini iki yana dağıtır: sol parçalar sola, sağ parçalar sağa, ortadakiler (kaput, tavan, bagaj, tamponlar)
/// az dolu yana. Bir sütunda beşten çok etiket varsa görünen alan uzar, araç aynı boyda kalır (web'deki fitSideLabels).
({List<PanelLabel> labels, double viewTop, double viewHeight}) fitSideLabels(Map<String, ({String name, PanelState state})> parts) {
  const gap = 60.0;
  const middle = 203.0;
  double pinY(String id) => _byId[id]!.pin.dy;
  int order(String a, String b) => pinY(a).compareTo(pinY(b));
  final left = [for (final id in parts.keys) if (id.startsWith('sol_')) id];
  final right = [for (final id in parts.keys) if (id.startsWith('sag_')) id];
  for (final id in [for (final id in parts.keys) if (!id.startsWith('sol_') && !id.startsWith('sag_')) id]..sort(order)) {
    (right.length <= left.length ? right : left).add(id);
  }
  final span = math.max(258.0, (math.max(left.length, right.length) - 1) * gap);
  final top = middle - span / 2;
  final bottom = middle + span / 2;

  List<PanelLabel> place(List<String> column, PanelSide side) {
    if (column.isEmpty) return const [];
    column.sort(order);
    final step = column.length > 1 ? math.min(gap, span / (column.length - 1)) : 0.0;
    final ys = [for (final id in column) pinY(id).clamp(top, bottom).toDouble()];
    for (var i = 1; i < ys.length; i++) {
      ys[i] = math.max(ys[i], ys[i - 1] + step);
    }
    // Alttan taşan sütun yukarı itilir.
    ys.last = math.min(ys.last, bottom);
    for (var i = ys.length - 2; i >= 0; i--) {
      ys[i] = math.min(ys[i], ys[i + 1] - step);
    }
    return [for (var i = 0; i < column.length; i++) PanelLabel(id: column[i], name: parts[column[i]]!.name, state: parts[column[i]]!.state, side: side, y: ys[i])];
  }

  return (labels: [...place(left, PanelSide.left), ...place(right, PanelSide.right)], viewTop: top - 28, viewHeight: span + 56);
}

class CarPanelMap extends StatelessWidget {
  const CarPanelMap({
    super.key,
    required this.states,
    required this.labels,
    required this.semanticLabel,
    this.viewTop = 0,
    this.viewHeight = 420,
    this.tint,
    this.onToggle,
    this.maxWidth = 400,
  });

  final Map<String, PanelState> states;
  final List<PanelLabel> labels;
  final String semanticLabel;
  final double viewTop;
  final double viewHeight;

  /// Aracın bütününe verilen hafif renk (tamamı orijinal → yeşil).
  final Color? tint;

  /// Verilirse etiketi olan parçalar ve etiketler düğme olur (tahmin formu).
  final ValueChanged<String>? onToggle;
  final double maxWidth;

  static const _nameStyle = TextStyle(fontSize: 11.5, height: 1.2, fontWeight: FontWeight.w600);
  static const _stateStyle = TextStyle(fontSize: 10.5, height: 1.25, fontWeight: FontWeight.w600);

  /// Parçanın kendisi ya da en yakın uç: kapılar telefonda 20 dp genişliğinde, parmak kıyısına denk gelebilir.
  String? _hit(Offset point) {
    final ids = {for (final l in labels) l.id};
    for (final p in carPanels) {
      if (ids.contains(p.id) && p.path.contains(point)) return p.id;
    }
    final near = [for (final id in ids) (id: id, d: (_byId[id]!.pin - point).distance)]..sort((a, b) => a.d.compareTo(b.d));
    return near.isNotEmpty && near.first.d < 30 ? near.first.id : null;
  }

  @override
  Widget build(BuildContext context) {
    final map = LayoutBuilder(
      builder: (context, constraints) {
        final width = math.min(constraints.maxWidth, maxWidth);
        final scale = width / _viewW;
        // Dar şemada durum sözcüğüne yer yok; kenar çizgisinin rengi durumu söylemeye devam eder.
        final words = width >= 290;
        final column = width * _labelColumn;
        // "Çamurluk" yan sütuna sığmayıp harf harf bölünmesin: sığmıyorsa bütün etiketler aynı oranda küçülür.
        final fit = math.min(
          fitWordsFactor(context, labels.where((l) => l.side.index < 2).map((l) => l.name), _nameStyle, column - 10),
          words ? fitWordsFactor(context, labels.where((l) => l.side.index < 2).map((l) => l.state.label), _stateStyle, column - 10) : 1.0,
        );
        return Center(
          child: SizedBox(
            width: width,
            height: viewHeight * scale,
            child: Stack(
              clipBehavior: Clip.none,
              children: [
                Positioned.fill(
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTapUp: onToggle == null
                        ? null
                        : (tap) {
                            final id = _hit(tap.localPosition / scale + Offset(0, viewTop));
                            if (id != null) onToggle!(id);
                          },
                    child: RepaintBoundary(
                      child: CustomPaint(
                        painter: _CarPainter(
                          states: Map.of(states),
                          labels: labels,
                          viewTop: viewTop,
                          tint: tint,
                          dark: Theme.of(context).brightness == Brightness.dark,
                          surface: Theme.of(context).colorScheme.surface,
                          muted: AppColors.of(context).muted,
                        ),
                      ),
                    ),
                  ),
                ),
                for (final label in labels) _label(context, label, scale, width, words, fit),
              ],
            ),
          ),
        );
      },
    );
    return Semantics(container: true, label: semanticLabel, child: map);
  }

  Widget _label(BuildContext context, PanelLabel label, double scale, double width, bool words, double fit) {
    final c = AppColors.of(context);
    final tone = panelTone[label.state] ?? c.borderStrong;
    final left = label.side == PanelSide.left;
    final side = left || label.side == PanelSide.right;
    final edge = BorderSide(color: tone, width: 2);
    Widget box = Container(
      padding: side ? EdgeInsets.fromLTRB(left ? 0 : 8, 4, left ? 8 : 0, 4) : const EdgeInsets.symmetric(horizontal: 11, vertical: 5),
      decoration: side
          ? BoxDecoration(border: left ? Border(right: edge) : Border(left: edge))
          : BoxDecoration(color: c.surface2, borderRadius: BorderRadius.circular(9), border: Border.all(color: tone)),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: !side ? CrossAxisAlignment.center : (left ? CrossAxisAlignment.end : CrossAxisAlignment.start),
        children: [
          Text(
            label.name,
            textAlign: !side ? TextAlign.center : (left ? TextAlign.right : TextAlign.left),
            style: _nameStyle.copyWith(fontSize: 11.5 * fit, color: Theme.of(context).colorScheme.onSurface),
          ),
          if (words) Text(label.state.label, textAlign: left ? TextAlign.right : TextAlign.left, style: _stateStyle.copyWith(fontSize: 10.5 * fit, color: panelTextColor(context, label.state))),
        ],
      ),
    );
    if (onToggle != null) {
      box = Semantics(
        button: true,
        label: '${label.name}: ${label.state.label}. Değiştirmek için dokun.',
        excludeSemantics: true,
        onTap: () => onToggle!(label.id),
        child: GestureDetector(behavior: HitTestBehavior.opaque, onTap: () => onToggle!(label.id), child: box),
      );
    }
    final top = (label.y - viewTop) * scale;
    return side
        ? Positioned(
            left: left ? 0 : null,
            right: left ? null : 0,
            top: top,
            width: width * _labelColumn,
            child: FractionalTranslation(translation: const Offset(0, -0.5), child: box),
          )
        : Positioned(left: 0, right: 0, top: top, child: FractionalTranslation(translation: const Offset(0, -0.5), child: Center(child: box)));
  }
}

class _CarPainter extends CustomPainter {
  _CarPainter({required this.states, required this.labels, required this.viewTop, required this.tint, required this.dark, required this.surface, required this.muted});

  final Map<String, PanelState> states;
  final List<PanelLabel> labels;
  final double viewTop;
  final Color? tint;
  final bool dark;
  final Color surface;
  final Color muted;

  @override
  void paint(Canvas canvas, Size size) {
    final scale = size.width / _viewW;
    canvas
      ..save()
      ..scale(scale)
      ..translate(0, -viewTop);

    Paint stroke(Color color, double width) => Paint()
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round
      ..strokeWidth = width
      ..color = color;

    final edge = dark ? const Color(0xFF2B2F37) : const Color(0xFFC3C9D3);
    final sheen = dark ? const Color(0xFF4A505C) : const Color(0xFFEEF1F5);
    final mid = dark ? const Color(0xFF30343D) : const Color(0xFFD5DAE2);
    final line = dark ? const Color(0xFF5B6270) : const Color(0xFF8B94A3);
    final metal = Paint()
      ..shader = LinearGradient(colors: [edge, sheen, mid, sheen, edge], stops: const [0, 0.28, 0.5, 0.72, 1]).createShader(const Rect.fromLTRB(114, 0, 226, 1));

    // Aracın altındaki yumuşak gölge.
    const shadow = Rect.fromLTRB(84, 38, 256, 374);
    canvas.drawOval(
      shadow,
      Paint()..shader = RadialGradient(colors: [Colors.black.withValues(alpha: dark ? 0.6 : 0.24), Colors.transparent]).createShader(shadow, textDirection: TextDirection.ltr),
    );
    for (final w in _wheels) {
      final rect = RRect.fromRectAndRadius(w & const Size(9, 33), const Radius.circular(3.5));
      canvas
        ..drawRRect(rect, Paint()..color = const Color(0xFF07080A))
        ..drawRRect(rect, stroke(const Color(0xFF2C3038), 0.8));
    }
    canvas.drawPath(_bodyPath, Paint()..color = dark ? const Color(0xFF0C0E12) : const Color(0xFF9AA3B1));

    PanelState of(CarPanel p) => states[p.id] ?? PanelState.orijinal;
    for (final p in carPanels.where((p) => of(p) == PanelState.orijinal)) {
      canvas
        ..drawPath(p.path, metal)
        ..drawPath(p.path, stroke(line.withValues(alpha: 0.5), 0.7));
    }
    // İşaretli parçalar üstte: altlarında parlama, onun üstünde metal yüzey.
    for (final p in carPanels.where((p) => of(p) != PanelState.orijinal)) {
      final tone = panelTone[of(p)]!;
      canvas
        ..drawPath(
            p.path,
            Paint()
              ..color = tone.withValues(alpha: 0.4)
              ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 4))
        ..drawPath(p.path, metal);
      if (of(p) == PanelState.lokal) {
        _hatch(canvas, p.path, tone);
      } else {
        canvas.drawPath(
          p.path,
          Paint()
            ..shader = LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter, colors: [tone.withValues(alpha: 0.95), tone.withValues(alpha: 0.66)])
                .createShader(p.path.getBounds()),
        );
      }
      canvas.drawPath(p.path, stroke(tone, 1.1));
    }

    if (tint != null) {
      canvas
        ..drawPath(_bodyPath, Paint()..color = tint!.withValues(alpha: 0.14))
        ..drawPath(_bodyPath, stroke(tint!.withValues(alpha: 0.55), 1.2));
    }
    for (final g in _glassPaths) {
      canvas
        ..drawPath(
          g,
          Paint()
            ..shader = const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF3D4A5C), Color(0xFF0F1319)], stops: [0, 0.5])
                .createShader(g.getBounds()),
        )
        ..drawPath(g, stroke(line.withValues(alpha: 0.35), 0.6));
    }
    for (final d in _creases) {
      canvas.drawPath(d, stroke(dark ? const Color(0x21FFFFFF) : const Color(0x29141E32), 0.8));
    }
    for (final d in _headlights) {
      canvas.drawPath(d, Paint()..color = const Color(0xE6E8F1FF));
    }
    for (final d in _taillights) {
      canvas.drawPath(d, Paint()..color = const Color(0xE6B3303F));
    }

    for (final label in labels) {
      final from = label._edge;
      final to = _byId[label.id]!.pin;
      final damaged = label.state != PanelState.orijinal;
      final tone = panelTone[label.state] ?? muted;
      // Etiketten yatay çıkar, parçaya yatay varır.
      final bend = (to.dx - from.dx) * 0.55;
      final leader = Path()
        ..moveTo(from.dx, from.dy)
        ..cubicTo(from.dx + bend, from.dy, to.dx - bend, to.dy, to.dx, to.dy);
      if (label.side.index < 2) canvas.drawPath(leader, stroke(surface.withValues(alpha: 0.7), 3.4));
      canvas
        ..drawPath(leader, stroke(tone.withValues(alpha: damaged ? 1 : 0.55), 1.3))
        ..drawCircle(to, 3.6, Paint()..color = const Color(0xFF14161B))
        ..drawCircle(to, 3.6, stroke(tone, 1.6));
      if (damaged) canvas.drawCircle(to, 1.4, Paint()..color = Colors.white);
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_CarPainter old) => true;
}
