# Probe of REQ-088

The probe was made once for both requests of lot 4.5: [REQ-087, probe.md](../REQ-087/probe.md), 2026-12-30. What it shows for the backup:

- `serialize()` of `node:sqlite` gives a whole image of the database, with what is still in the write-ahead log only, while another connection holds the write lock, and without a new file on the disk.
- `deserialize()` opens the image in memory once its bytes 18 and 19 are set to 1; `integrity_check` is `ok`; an image cut by one page is refused.

Read in the documentation, not tried: `age-encryption` (not installed). See the choice of the tool in [request.md](request.md).

## Not measured

A file of `age-encryption` opened by the `age` program: tried by hand before the lot closes. Linux, a database of a real size, a network disk and a synchronised folder: the first two in the box and in CI at the build, the others by hand by the person.
