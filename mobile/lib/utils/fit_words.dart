import 'dart:math' as math;

import 'package:flutter/widgets.dart';

/// Sözcük ortasından bölünmeyi önleyen küçültme oranı: [texts] içindeki en uzun sözcük [maxWidth]'e (cihazın yazı ölçeği
/// dahil) sığmıyorsa 1'den küçük bir oran döner (en az [minScale]); sığıyorsa 1. Yazı bu oranla küçülünce metin yine sözcük
/// sözcük sarar ve "…" ile kesilmez. Dar sütun ya da kutularda ("Elektrikli", "Çamurluk") harf harf bölünen etiketler için.
double fitWordsFactor(BuildContext context, Iterable<String> texts, TextStyle style, double maxWidth, {double minScale = 0.7}) {
  if (!maxWidth.isFinite || maxWidth <= 0) return 1;
  final effective = DefaultTextStyle.of(context).style.merge(style);
  final scaler = MediaQuery.textScalerOf(context);
  double longest = 0;
  for (final text in texts) {
    for (final word in text.split(' ')) {
      if (word.isEmpty) continue;
      final painter = TextPainter(
        text: TextSpan(text: word, style: effective),
        textDirection: TextDirection.ltr,
        textScaler: scaler,
        maxLines: 1,
      )..layout();
      longest = math.max(longest, painter.width);
      painter.dispose();
    }
  }
  if (longest <= maxWidth) return 1;
  // Yuvarlama ve yazı tipi farkı için %3 pay.
  return math.max(minScale, maxWidth / longest * 0.97);
}

/// [fitWordsFactor] ile küçültülmüş yazı stili (tek metin için).
TextStyle fitWordsStyle(BuildContext context, String text, TextStyle style, double maxWidth, {double minScale = 0.7}) {
  final factor = fitWordsFactor(context, [text], style, maxWidth, minScale: minScale);
  if (factor >= 1) return style;
  final size = style.fontSize ?? DefaultTextStyle.of(context).style.fontSize ?? 14;
  return style.copyWith(fontSize: size * factor);
}
