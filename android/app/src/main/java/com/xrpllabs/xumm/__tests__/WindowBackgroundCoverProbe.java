import com.xrpllabs.xumm.WindowBackground;

import java.util.Arrays;

public class WindowBackgroundCoverProbe {
    private static void print(int pictureWidth, int pictureHeight, int left, int top, int right, int bottom) {
        System.out.println(Arrays.toString(
                WindowBackground.coverBounds(pictureWidth, pictureHeight, left, top, right, bottom)));
    }

    public static void main(String[] args) {
        // the pattern (1782 x 2532) on a tall phone (1080 x 2400): the height decides
        print(1782, 2532, 0, 0, 1080, 2400);
        // on a wide window (a tablet in landscape, 2560 x 1600): the width decides
        print(1782, 2532, 0, 0, 2560, 1600);
        // the same shape as the picture: the picture is the area
        print(1782, 2532, 0, 0, 891, 1266);
        // an area that does not start at zero
        print(100, 100, 10, 20, 210, 120);
        // no size: the area
        print(0, 2532, 0, 0, 1080, 2400);
        print(1782, 2532, 5, 5, 5, 5);
    }
}
