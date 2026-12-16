import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:otopiyasa/theme/app_theme.dart';

/// Kayan seçicili düğme dizisi: Giriş yap / Kayıt ol, Verdiğim / İlanlarıma gelen gibi iki üç seçenek için.
///
/// Material SegmentedButton seçili parçaya tik işareti koyuyor, yazıyı kaydırıyor ve çerçevesiyle eski duruyordu. Burada seçili
/// seçeneğin arkasındaki kabartma kayar, yazılar yerinde kalır. Dar ekranda sığmayan yazı küçülür, kesilmez.
class SlideToggle<T> extends StatelessWidget {
  const SlideToggle({super.key, required this.options, required this.value, required this.onChanged, this.height = 46});

  final List<({T value, String label})> options;
  final T value;
  final ValueChanged<T> onChanged;
  final double height;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final scheme = Theme.of(context).colorScheme;
    final dark = scheme.brightness == Brightness.dark;
    final index = options.indexWhere((o) => o.value == value).clamp(0, options.length - 1);
    final duration = MediaQuery.disableAnimationsOf(context) ? Duration.zero : const Duration(milliseconds: 240);

    return Container(
      height: height,
      padding: const EdgeInsets.all(4),
      decoration: BoxDecoration(
        color: dark ? AppTheme.bgSoft : AppTheme.bgSoftLight,
        borderRadius: BorderRadius.circular(height / 2.8),
        border: Border.all(color: c.border),
      ),
      child: Stack(
        children: [
          AnimatedAlign(
            duration: duration,
            curve: Curves.easeOutCubic,
            alignment: Alignment(options.length < 2 ? 0 : -1 + 2 * index / (options.length - 1), 0),
            child: FractionallySizedBox(
              widthFactor: 1 / options.length,
              heightFactor: 1,
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: dark ? const Color(0xFF2A2E36) : Colors.white,
                  borderRadius: BorderRadius.circular(height / 2.8 - 4),
                  boxShadow: [BoxShadow(color: Colors.black.withValues(alpha: dark ? 0.35 : 0.10), blurRadius: 8, offset: const Offset(0, 2))],
                ),
              ),
            ),
          ),
          Row(
            children: [
              for (final (i, option) in options.indexed)
                Expanded(
                  child: Semantics(
                    button: true,
                    selected: i == index,
                    inMutuallyExclusiveGroup: true,
                    child: GestureDetector(
                      behavior: HitTestBehavior.opaque,
                      onTap: i == index
                          ? null
                          : () {
                              HapticFeedback.selectionClick();
                              onChanged(option.value);
                            },
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 8),
                        child: Center(
                          child: FittedBox(
                            fit: BoxFit.scaleDown,
                            child: AnimatedDefaultTextStyle(
                              duration: duration,
                              style: DefaultTextStyle.of(context).style.copyWith(
                                    fontSize: 14,
                                    fontWeight: FontWeight.w600,
                                    color: i == index ? scheme.onSurface : c.muted,
                                  ),
                              child: Text(option.label, softWrap: false),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ],
      ),
    );
  }
}
