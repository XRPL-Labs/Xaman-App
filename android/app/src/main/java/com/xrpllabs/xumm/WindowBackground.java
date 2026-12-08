package com.xrpllabs.xumm;

/** The window drawable is replaced only when the navigator color actually changes. */
public final class WindowBackground {
    private WindowBackground() {}

    public static boolean changed(int background, int lastWindowBackground) {
        return background != lastWindowBackground;
    }

    /**
     * Where a picture goes so that it covers an area and keeps its shape (the "centre crop" of an image view):
     * one scale for both directions, the larger of the two that the area needs, and the picture in the centre.
     * The part outside the area is cut by the caller.
     *
     * @return left, top, right, bottom of the picture. For a picture or an area without a size: the area.
     */
    public static int[] coverBounds(int pictureWidth, int pictureHeight, int left, int top, int right, int bottom) {
        int width = right - left;
        int height = bottom - top;
        if (pictureWidth <= 0 || pictureHeight <= 0 || width <= 0 || height <= 0) {
            return new int[] {left, top, right, bottom};
        }
        double scale = Math.max((double) width / pictureWidth, (double) height / pictureHeight);
        // never smaller than the area: no line of the colour under it at an edge
        int scaledWidth = Math.max(width, (int) Math.ceil(pictureWidth * scale));
        int scaledHeight = Math.max(height, (int) Math.ceil(pictureHeight * scale));
        int pictureLeft = left + Math.floorDiv(width - scaledWidth, 2);
        int pictureTop = top + Math.floorDiv(height - scaledHeight, 2);
        return new int[] {pictureLeft, pictureTop, pictureLeft + scaledWidth, pictureTop + scaledHeight};
    }
}
