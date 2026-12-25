# iOS: the blur of an image (`blurRadius`)

`<Image blurRadius>` is used for the backdrop of an xApp tile (`AppItem.tsx`). On iOS React Native makes the blur in
`RCTBlurredImageWithRadius` (`Libraries/Image/RCTImageBlurUtils.mm`) with `vImageBoxConvolve_ARGB8888`, which works on
4 bytes for each pixel.

## The fault (build 575 and before)

- An icon that is a grey PNG is decoded as grey with alpha: 2 bytes for each pixel.
- React Native drew such an image again with `UIGraphicsImageRenderer` and its default format, and assumed that the
  result has 4 bytes for each pixel. On iOS 27 the result is still grey with alpha.
- The buffers had the size of that image (992 bytes in a row for 495 pixels), the blur read and wrote 1980 bytes in a
  row. Each blur wrote 988 bytes after the end of its buffer.
- What was after the buffer decided the result: nothing (most phones, most tile sizes), or a crash a moment later in
  code that has no relation to the blur (the image scaler, the Objective-C runtime).
- On a phone with a 382 point layout (the iPhone Duo with its tab bar on a side) the tile is 165 points wide, the icon
  is 495 pixels, and the write went into memory that other code used (in one crash report: 492 bytes into the next,
  read-only memory region). The app crashed there when the xApps tab showed an xApp with a grey icon. On an iPhone 12
  (other tile size) the same steps gave no crash.

## The fix

`patches/react-native+0.74.2.patch`, section `RCTImageBlurUtils.mm` (iOS only, compiled from source with the pods):

- an image goes to the blur only when it has 8 bits for each component, 4 bytes for each pixel, alpha, and a row of at
  least `width * 4` bytes;
- another image is first drawn into a bitmap of exactly that layout (sRGB, premultiplied alpha first);
- if that is not possible, the image is shown without a blur;
- the copy into the buffer is not longer than the data of the image.

## How to check

On a simulator with a Debug build, attach `lldb` and log the buffers of each blur:

```
breakpoint set -n vImageBoxConvolve_ARGB8888 -G true -C "memory read -fx -s8 -c4 $x0"
```

The 4 values are data, height, width and bytes in a row. Each call must have bytes in a row ≥ 4 × width. Open the
xApps tab on a phone with a narrow layout (the iPhone Duo simulator).

| | calls | bytes in a row < 4 × width |
|---|---|---|
| before the fix | 180 | 16 (width 495, 992 bytes in a row) |
| after the fix | 180 | 0 |
