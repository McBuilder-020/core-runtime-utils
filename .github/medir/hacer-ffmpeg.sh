#!/bin/bash
# uso: hacer-ffmpeg.sh <destino>  FFmpeg 4.4 (mismos soname que Ubuntu 22.04) solo con los decodificadores que usa el launcher. LGPL 2.1.
set -e; O=$(realpath -m "$1"); V=4.4.9; T=$(mktemp -d); cd $T
curl -fsSL --connect-timeout 10 --max-time 60 --retry 4 --retry-all-errors -o f.tar.xz https://ffmpeg.org/releases/ffmpeg-$V.tar.xz; echo "c85dc1f9f35c34bcd1bbba3fdbb44ece296e13769f822534b28b7b1c7be302a1  f.tar.xz" | sha256sum -c -; tar -xf f.tar.xz; cd ffmpeg-$V
./configure --prefix="$O" --enable-shared --disable-static --disable-programs --disable-doc --disable-everything --disable-autodetect --disable-network --disable-debug \
  --enable-decoder=h264,aac,mp3 --enable-parser=h264,aac,mpegaudio >/dev/null
make -j$(nproc) >/dev/null 2>&1; make install >/dev/null; ls -la "$O"/lib/*.so.*.*.*; grep -E "^#define CONFIG_(GPL|NONFREE|LGPLV3) " config.h
