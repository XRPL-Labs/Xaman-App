package com.xrpllabs.xumm;

import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.drawable.Drawable;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

/**
 * A picture on a colour that covers its area and keeps its shape, as the "centre crop" of an image view does.
 *
 * For the window behind the start layout. A bitmap in a theme drawable can only be stretched to the window
 * ("fill") or drawn at its own size: on a tall phone the stretched pattern was squeezed. This drawable draws
 * the pattern the same way as the start layout draws it, so the two are the same picture.
 */
final class CoverDrawable extends Drawable {
    private final Drawable picture;
    private final int color;

    CoverDrawable(@NonNull Drawable picture, int color) {
        this.picture = picture;
        this.color = color;
    }

    @Override
    protected void onBoundsChange(@NonNull Rect bounds) {
        int[] cover = WindowBackground.coverBounds(
                picture.getIntrinsicWidth(), picture.getIntrinsicHeight(),
                bounds.left, bounds.top, bounds.right, bounds.bottom);
        picture.setBounds(cover[0], cover[1], cover[2], cover[3]);
    }

    @Override
    public void draw(@NonNull Canvas canvas) {
        Rect bounds = getBounds();
        if (bounds.isEmpty()) {
            return;
        }
        int save = canvas.save();
        canvas.clipRect(bounds);
        canvas.drawColor(color);
        picture.draw(canvas);
        canvas.restoreToCount(save);
    }

    @Override
    public void setAlpha(int alpha) {
        // the window background is always solid
    }

    @Override
    public void setColorFilter(@Nullable ColorFilter colorFilter) {
        // no filter on the window background
    }

    @Override
    public int getOpacity() {
        return PixelFormat.OPAQUE;
    }
}
