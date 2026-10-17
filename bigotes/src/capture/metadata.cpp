#include "eth/capture/metadata.hpp"
#include <algorithm>
#include <array>
#include <cstdio>
#include <cstdint>
#include <limits>
#include <stdexcept>
#include <vector>
#ifdef _WIN32
#include <io.h>
#include <fcntl.h>
#include <share.h>
#include <sys/stat.h>
#else
#include <fcntl.h>
#include <unistd.h>
#endif

namespace eth::capture {
namespace {
using Bytes = std::vector<std::uint8_t>;
constexpr std::uint64_t LIMIT = 64U * 1024U * 1024U;
void require(bool ok, const char* text) { if (!ok) throw std::runtime_error(text); }
struct File {
    std::FILE* f = nullptr;
    explicit File(const std::filesystem::path& path, bool output = false) {
        int fd = -1;
#ifdef _WIN32
        const int flags = output ? _O_CREAT | _O_EXCL | _O_RDWR | _O_BINARY : _O_RDONLY | _O_BINARY;
        if (_wsopen_s(&fd, path.c_str(), flags, _SH_DENYWR, _S_IREAD | _S_IWRITE) == 0)
            f = _fdopen(fd, output ? "w+b" : "rb");
#else
        fd = ::open(path.c_str(), output ? O_CREAT | O_EXCL | O_RDWR : O_RDONLY, 0600);
        if (fd >= 0) f = ::fdopen(fd, output ? "w+b" : "rb");
#endif
        if (!f && fd >= 0) {
#ifdef _WIN32
            _close(fd);
#else
            ::close(fd);
#endif
        }
        require(f != nullptr, output ? "Cannot create new output" : "Input is busy or unavailable");
    }
    ~File() { if (f) std::fclose(f); }
    File(const File&) = delete;
    File& operator=(const File&) = delete;
    void seek(std::uint64_t position) {
        require(position <= static_cast<std::uint64_t>(std::numeric_limits<std::int64_t>::max()), "Offset overflow");
#ifdef _WIN32
        require(_fseeki64(f, static_cast<__int64>(position), SEEK_SET) == 0, "Seek failed");
#else
        require(fseeko(f, static_cast<off_t>(position), SEEK_SET) == 0, "Seek failed");
#endif
    }
    Bytes read(std::uint64_t position, std::uint64_t length) {
        require(length <= LIMIT, "Metadata exceeds limit");
        seek(position);
        Bytes bytes(static_cast<std::size_t>(length));
        require(std::fread(bytes.data(), 1, bytes.size(), f) == bytes.size(), "Truncated file");
        return bytes;
    }
    void write(std::uint64_t position, const Bytes& bytes) {
        seek(position);
        require(std::fwrite(bytes.data(), 1, bytes.size(), f) == bytes.size(), "Write failed");
    }
    void flush() {
        require(std::fflush(f) == 0, "Flush failed");
#ifdef _WIN32
        require(_commit(_fileno(f)) == 0, "Sync failed");
#else
        require(::fsync(::fileno(f)) == 0, "Sync failed");
#endif
    }
};
std::uint64_t number(const Bytes& b, std::size_t p, std::size_t n) {
    require(n <= 8 && p <= b.size() && n <= b.size() - p, "Invalid integer");
    std::uint64_t value = 0;
    for (std::size_t i = 0; i < n; ++i) value = (value << 8U) | b[p + i];
    return value;
}
Bytes integer(std::uint64_t value, std::size_t width) {
    Bytes bytes(width);
    for (std::size_t i = width; i > 0; --i) { bytes[i - 1] = static_cast<std::uint8_t>(value & 255U); value >>= 8U; }
    require(value == 0, "Integer overflow");
    return bytes;
}
void append(Bytes& to, const Bytes& from) {
    require(to.size() <= LIMIT && from.size() <= LIMIT - to.size(), "Metadata exceeds limit");
    to.insert(to.end(), from.begin(), from.end());
}
Bytes text(const std::string& value) { return Bytes(value.begin(), value.end()); }
std::uint32_t cc(const char* p) {
    return (static_cast<std::uint32_t>(static_cast<unsigned char>(p[0])) << 24U)
        | (static_cast<std::uint32_t>(static_cast<unsigned char>(p[1])) << 16U)
        | (static_cast<std::uint32_t>(static_cast<unsigned char>(p[2])) << 8U)
        | static_cast<unsigned char>(p[3]);
}
void copy(File& input, File& output, std::uint64_t length, int (*cancelled)(void*), void* context) {
    Bytes buffer(1024 * 1024);
    input.seek(0); output.seek(0);
    while (length) {
        require(!cancelled || !cancelled(context), "Metadata disabled during copy");
        const auto count = static_cast<std::size_t>(std::min<std::uint64_t>(length, buffer.size()));
        require(std::fread(buffer.data(), 1, count, input.f) == count, "Source changed or truncated");
        require(std::fwrite(buffer.data(), 1, count, output.f) == count, "Copy failed");
        length -= count;
    }
}
struct Box { std::uint64_t pos, size, header; std::uint32_t type; };
Box mp4_box(const Bytes& bytes, std::size_t pos, std::uint64_t available) {
    require(available >= 8, "Truncated MP4 box");
    std::uint64_t size = number(bytes, pos, 4), header = 8;
    if (size == 1) { header = 16; size = number(bytes, pos + 8, 8); }
    // Size-to-EOF media atoms are not proof that a recording has finished.
    require(size >= header && size <= available, "Incomplete or unsupported MP4 box");
    return {pos, size, header, static_cast<std::uint32_t>(number(bytes, pos + 4, 4))};
}
std::vector<Box> children(const Bytes& bytes, std::size_t start = 0) {
    std::vector<Box> result;
    while (start < bytes.size()) {
        require(result.size() < 100000, "Too many MP4 boxes");
        auto box = mp4_box(bytes, start, bytes.size() - start);
        result.push_back(box); start += static_cast<std::size_t>(box.size);
    }
    return result;
}
Bytes slice(const Bytes& b, std::uint64_t p, std::uint64_t n) {
    require(p <= b.size() && n <= b.size() - p, "Invalid metadata range");
    return Bytes(b.begin() + static_cast<std::ptrdiff_t>(p), b.begin() + static_cast<std::ptrdiff_t>(p + n));
}
Bytes box(std::uint32_t type, const Bytes& body) {
    Bytes result = integer(body.size() + 8, 4);
    append(result, integer(type, 4)); append(result, body); return result;
}
Bytes item(std::uint32_t key, const std::string& value) {
    Bytes payload = integer(1, 4); append(payload, integer(0, 4)); append(payload, text(value));
    return box(key, box(cc("data"), payload));
}
Bytes merge_list(const Bytes& old, const Bytes& added) {
    Bytes result;
    for (const auto& child : children(old))
        if (child.type != 0xa9415254U && child.type != 0xa9636d74U)
            append(result, slice(old, child.pos, child.size));
    append(result, added); return result;
}
Bytes merge_meta(const Bytes& old, const Bytes& added) {
    require(old.empty() || old.size() >= 4, "Invalid meta box");
    Bytes result = old.empty() ? integer(0, 4) : slice(old, 0, 4);
    bool handler = false, list = false;
    if (!old.empty()) for (const auto& child : children(old, 4)) {
        if (child.type == cc("hdlr")) {
            const auto payload = slice(old, child.pos + child.header, child.size - child.header);
            require(payload.size() >= 12 && number(payload, 8, 4) == cc("mdir"), "Unsupported MP4 metadata handler");
            handler = true;
        }
        if (child.type == cc("ilst")) {
            require(!list, "Multiple ilst boxes"); list = true;
            append(result, box(cc("ilst"), merge_list(slice(old, child.pos + child.header, child.size - child.header), added)));
        } else append(result, slice(old, child.pos, child.size));
    }
    if (!handler) {
        Bytes h(8, 0); append(h, integer(cc("mdir"), 4)); append(h, Bytes(13, 0));
        append(result, box(cc("hdlr"), h));
    }
    if (!list) append(result, box(cc("ilst"), added));
    return result;
}
Bytes merge_udta(const Bytes& old, const Bytes& added) {
    Bytes result; bool found = false;
    for (const auto& child : children(old)) {
        if (child.type == cc("meta")) {
            require(!found, "Multiple metadata containers"); found = true;
            append(result, box(cc("meta"), merge_meta(slice(old, child.pos + child.header, child.size - child.header), added)));
        } else append(result, slice(old, child.pos, child.size));
    }
    if (!found) append(result, box(cc("meta"), merge_meta({}, added)));
    return result;
}
void tag_mp4(File& input, File& output, std::uint64_t length, const std::string& player, const std::string& metadata, int (*cancelled)(void*), void* context) {
    Box movie{}; bool media = false; std::size_t count = 0;
    for (std::uint64_t pos = 0; pos < length;) {
        require(++count <= 100000, "Too many MP4 boxes");
        const auto head = input.read(pos, std::min<std::uint64_t>(16, length - pos));
        auto top = mp4_box(head, 0, length - pos); top.pos = pos;
        require(top.type != cc("moof") && top.type != cc("cmov"), "Fragmented or compressed MP4 is not supported");
        if (top.type == cc("moov")) { require(movie.size == 0, "Multiple moov boxes"); movie = top; }
        if (top.type == cc("mdat")) media = true;
        pos += top.size;
    }
    require(movie.size && media, "Recording is not finalized");
    const auto old = input.read(movie.pos + movie.header, movie.size - movie.header);
    Bytes additions = item(0xa9415254U, player); append(additions, item(0xa9636d74U, metadata));
    Bytes body; bool found = false;
    for (const auto& child : children(old)) {
        require(child.type != cc("cmov") && child.type != cc("mvex"), "Compressed or fragmented movie is unsupported");
        if (child.type == cc("udta")) {
            require(!found, "Multiple user data boxes"); found = true;
            append(body, box(cc("udta"), merge_udta(slice(old, child.pos + child.header, child.size - child.header), additions)));
        } else append(body, slice(old, child.pos, child.size));
    }
    if (!found) append(body, box(cc("udta"), merge_udta({}, additions)));
    copy(input, output, length, cancelled, context);
    // Keep every media byte and chunk offset stationary. The replacement moov is appended.
    output.write(movie.pos + 4, integer(cc("free"), 4));
    output.write(length, box(cc("moov"), body));
}

struct Element { std::uint64_t pos, body, end, id; std::size_t id_width, size_width; };
Element element(const Bytes& bytes, std::size_t pos, std::uint64_t available) {
    const auto start = pos;
    require(pos < bytes.size() && bytes[pos] != 0, "Invalid EBML ID");
    std::size_t iw = 1; std::uint8_t bit = 0x80;
    while (!(bytes[pos] & bit)) { bit >>= 1U; ++iw; }
    require(iw <= 4, "Invalid EBML ID width");
    auto id = number(bytes, pos, iw); pos += iw;
    require(pos < bytes.size() && bytes[pos] != 0, "Invalid EBML size");
    std::size_t sw = 1; bit = 0x80;
    while (!(bytes[pos] & bit)) { bit >>= 1U; ++sw; }
    auto size = number(bytes, pos, sw) & ((std::uint64_t{1} << (7U * sw)) - 1U);
    require(size != (std::uint64_t{1} << (7U * sw)) - 1U, "Unfinished/unknown-size Matroska element");
    require(iw + sw <= available && size <= available - iw - sw, "Truncated EBML element");
    return {start, start + iw + sw, start + iw + sw + size, id, iw, sw};
}
std::vector<Element> elements(const Bytes& bytes) {
    std::vector<Element> result;
    for (std::size_t pos = 0; pos < bytes.size();) {
        require(result.size() < 100000, "Too many EBML elements");
        const auto e = element(bytes, pos, bytes.size() - pos);
        result.push_back(e); pos = static_cast<std::size_t>(e.end);
    }
    return result;
}
Bytes vint(std::uint64_t value, std::size_t width = 0) {
    if (!width) { width = 1; while (width < 8 && value >= (std::uint64_t{1} << (7U * width)) - 1U) ++width; }
    require(width <= 8 && value < (std::uint64_t{1} << (7U * width)) - 1U, "EBML size overflow");
    return integer(value | (std::uint64_t{1} << (7U * width)), width);
}
Bytes ebml(std::uint64_t id, const Bytes& body) {
    std::size_t width = 1; while (width < 4 && id >= (std::uint64_t{1} << (8U * width))) ++width;
    Bytes result = integer(id, width); append(result, vint(body.size())); append(result, body); return result;
}
Bytes padding(std::uint64_t length) {
    require(length >= 2 && length <= LIMIT, "Insufficient metadata padding");
    for (std::size_t width = 1; width <= 8; ++width) {
        if (length >= 1 + width && length - 1 - width < (std::uint64_t{1} << (7U * width)) - 1U) {
            Bytes result{0xec}; append(result, vint(length - 1 - width, width));
            result.resize(static_cast<std::size_t>(length), 0); return result;
        }
    }
    throw std::runtime_error("Invalid Void size");
}
void tag_mkv(File& input, File& output, std::uint64_t length, const std::string& player, const std::string& metadata, int (*cancelled)(void*), void* context) {
    auto read_element = [&](std::uint64_t pos, std::uint64_t end) {
        auto e = element(input.read(pos, std::min<std::uint64_t>(12, end - pos)), 0, end - pos);
        e.pos += pos; e.body += pos; e.end += pos; return e;
    };
    const auto header = read_element(0, length);
    require(header.id == 0x1a45dfa3U, "Not an EBML file");
    const auto segment = read_element(header.end, length);
    require(segment.id == 0x18538067U && segment.end == length, "Unsupported Matroska segment layout");
    std::vector<Element> top;
    for (auto pos = segment.body; pos < segment.end;) {
        require(top.size() < 100000, "Too many Matroska elements");
        auto e = read_element(pos, segment.end); top.push_back(e); pos = e.end;
        require(e.id != 0xbf, "Segment CRC is unsupported");
    }
    Bytes tags; std::vector<Element> old_tags;
    for (const auto& e : top) if (e.id == 0x1254c367U) {
        old_tags.push_back(e);
        const auto body = input.read(e.body, e.end - e.body);
        for (const auto& tag : elements(body)) if (tag.id != 0xbf)
            append(tags, slice(body, tag.pos, tag.end - tag.pos));
    }
    auto simple = [](const std::string& name, const std::string& value) {
        auto body = ebml(0x45a3, text(name)); append(body, ebml(0x4487, text(value))); return ebml(0x67c8, body);
    };
    Bytes tag = ebml(0x63c0, {});
    append(tag, simple("ARTIST", player)); append(tag, simple("COMMENT", metadata));
    append(tags, ebml(0x7373, tag));
    const auto added = ebml(0x1254c367, tags);
    const auto new_size = vint(length - segment.body + added.size(), segment.size_width);
    auto seek_it = std::find_if(top.begin(), top.end(), [](const Element& e) { return e.id == 0x114d9b74U; });
    require(seek_it != top.end(), "No Matroska SeekHead");
    require(std::count_if(top.begin(), top.end(), [](const Element& e) { return e.id == 0x114d9b74U; }) == 1, "Multiple Matroska SeekHeads are unsupported");
    const auto seek = *seek_it;
    std::uint64_t region_end = seek.end;
    for (auto it = seek_it + 1; it != top.end() && it->id == 0xec; ++it) region_end = it->end;
    Bytes entries;
    const auto old_seek = input.read(seek.body, seek.end - seek.body);
    for (const auto& entry : elements(old_seek)) {
        if (entry.id == 0xbf) continue;
        bool points_to_tags = false;
        if (entry.id == 0x4dbb) {
            const auto fields = slice(old_seek, entry.body, entry.end - entry.body);
            for (const auto& field : elements(fields)) if (field.id == 0x53ab)
                points_to_tags = number(fields, static_cast<std::size_t>(field.body), static_cast<std::size_t>(field.end - field.body)) == 0x1254c367U;
        }
        if (!points_to_tags) append(entries, slice(old_seek, entry.pos, entry.end - entry.pos));
    }
    auto link = ebml(0x53ab, integer(0x1254c367, 4));
    append(link, ebml(0x53ac, integer(length - segment.body, 8)));
    append(entries, ebml(0x4dbb, link));
    auto replacement = ebml(0x114d9b74, entries);
    const auto region_size = region_end - seek.pos;
    require(replacement.size() <= region_size && region_size - replacement.size() != 1, "Insufficient SeekHead padding");
    if (replacement.size() < region_size) append(replacement, padding(region_size - replacement.size()));
    copy(input, output, length, cancelled, context);
    output.write(segment.pos + segment.id_width, new_size);
    output.write(seek.pos, replacement);
    for (const auto& e : old_tags) output.write(e.pos, padding(e.end - e.pos));
    output.write(length, added);
}
} // namespace

bool tag_file(const std::filesystem::path& input_path, const std::filesystem::path& output_path,
              const std::string& player, const std::string& metadata, std::string& error,
              int (*cancelled)(void*), void* context) {
    bool created = false;
    try {
        require(!cancelled || !cancelled(context), "Metadata disabled");
        require(player.size() <= 512 && metadata.size() <= 16384, "Capture metadata too large");
        require(!std::filesystem::is_symlink(std::filesystem::symlink_status(input_path)), "Symlink input refused");
        const auto length = std::filesystem::file_size(input_path);
        const auto modified = std::filesystem::last_write_time(input_path);
        File input(input_path);
        const auto signature = input.read(0, std::min<std::uint64_t>(16, length));
        File output(output_path, true); created = true;
        if (signature.size() >= 4 && number(signature, 0, 4) == 0x1a45dfa3U)
            tag_mkv(input, output, length, player, metadata, cancelled, context);
        else tag_mp4(input, output, length, player, metadata, cancelled, context);
        require(std::filesystem::file_size(input_path) == length && std::filesystem::last_write_time(input_path) == modified, "Recording changed during metadata write");
        require(!cancelled || !cancelled(context), "Metadata disabled");
        output.flush();
        return true;
    } catch (const std::exception& e) {
        error = e.what();
        if (created) { std::error_code ignored; std::filesystem::remove(output_path, ignored); }
        return false;
    }
}
} // namespace eth::capture
