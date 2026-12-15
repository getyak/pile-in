// Local macOS helper. Never log paths, volume identifiers or command arguments.
// The mount/device number is only meaningful during this invocation.
#include <errno.h>
#include <fcntl.h>
#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/attr.h>
#include <sys/fsgetpath.h>
#include <sys/mount.h>
#include <sys/stat.h>
#include <unistd.h>
#include <uuid/uuid.h>

enum { OFFLINE = 10, DENIED = 11, MISSING = 12, AMBIGUOUS = 13, UNSUPPORTED = 14 };
static int failure(void) {
    return errno == EACCES || errno == EPERM ? DENIED : MISSING;
}

static int volume(const char *path, uuid_t uuid) {
    struct attrlist request = { .bitmapcount = ATTR_BIT_MAP_COUNT,
        .volattr = ATTR_VOL_INFO | ATTR_VOL_UUID | ATTR_VOL_CAPABILITIES };
    struct __attribute__((packed, aligned(4))) {
        uint32_t length;
        vol_capabilities_attr_t capabilities;
        uuid_t uuid;
    } info = {0};
    if (getattrlist(path, &request, &info, sizeof(info), FSOPT_NOFOLLOW) < 0) return failure();
    uint32_t flags = info.capabilities.valid[VOL_CAPABILITIES_FORMAT] &
                     info.capabilities.capabilities[VOL_CAPABILITIES_FORMAT];
    if (info.length != sizeof(info) || uuid_is_null(info.uuid) ||
        !(flags & VOL_CAP_FMT_PERSISTENTOBJECTIDS) || !(flags & VOL_CAP_FMT_PATH_FROM_ID)) return UNSUPPORTED;
    uuid_copy(uuid, info.uuid);
    return 0;
}

// Search mounted local volumes only. A duplicate UUID cannot select an owner.
static int locate(const uuid_t uuid, fsid_t *fsid) {
    struct statfs *mounts;
    int count = getmntinfo(&mounts, MNT_NOWAIT), found = 0;
    for (int i = 0; i < count; ++i) {
        uuid_t candidate;
        if (!(mounts[i].f_flags & MNT_LOCAL) || strcmp(mounts[i].f_fstypename, "apfs") != 0) continue;
        if (volume(mounts[i].f_mntonname, candidate) || uuid_compare(uuid, candidate)) continue;
        if (found && memcmp(fsid, &mounts[i].f_fsid, sizeof(*fsid))) return AMBIGUOUS;
        *fsid = mounts[i].f_fsid;
        found = 1;
    }
    return found ? 0 : OFFLINE;
}

int main(int argc, char **argv) {
    const int capture = argc == 3 && !strcmp(argv[1], "capture");
    const int resolve = argc == 5 && !strcmp(argv[1], "resolve");
    const int launch = argc >= 6 && !strcmp(argv[1], "launch");
    if (!capture && !resolve && !launch) return MISSING;
    char path[PATH_MAX], *end = NULL;
    const char *root = argv[2];
    uuid_t uuid, actual;
    uint64_t inode;
    if (capture) {
        struct statfs filesystem;
        if (statfs(root, &filesystem)) return failure();
        if (!(filesystem.f_flags & MNT_LOCAL) || strcmp(filesystem.f_fstypename, "apfs")) return UNSUPPORTED;
        int err = volume(root, uuid);
        if (err) return err;
        struct stat st;
        if (lstat(root, &st) || !S_ISDIR(st.st_mode)) return failure();
        inode = st.st_ino;
    } else {
        if (uuid_parse(argv[3], uuid)) return MISSING;
        inode = strtoull(argv[4], &end, 10);
        if (!inode || *end) return MISSING;
    }
    fsid_t fsid;
    int err = locate(uuid, &fsid);
    if (err) return err;
    if (resolve) {
        struct stat previous;
        uuid_t previousVolume;
        if (lstat(root, &previous) || !S_ISDIR(previous.st_mode) || previous.st_ino != inode ||
            volume(root, previousVolume) || uuid_compare(uuid, previousVolume)) {
            if (fsgetpath(path, sizeof(path), &fsid, inode) < 0) return failure();
            root = path;
        }
    }
    int fd = open(root, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    if (fd < 0) return failure();
    struct stat st;
    struct statfs fs;
    if (fstat(fd, &st) || fstatfs(fd, &fs) || fchdir(fd)) return failure();
    if (st.st_ino != inode || memcmp(&fs.f_fsid, &fsid, sizeof(fsid)) ||
        volume(".", actual) || uuid_compare(uuid, actual)) return MISSING;
    if (launch) {
        // The child inherits the verified cwd, without a shell or another chdir.
        if (argv[5][0] != '/') return 126;
        execv(argv[5], argv + 5);
        return 126;
    }
    char key[37];
    uuid_unparse_lower(uuid, key);
    printf("%s\n%" PRIu64 "\n%u\n%s", key, inode, (unsigned)st.st_dev, root);
    return 0;
}
