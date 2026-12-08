# 0005. BodyParts3D and Human Reference Atlas as 3D sources

- Status: Accepted
- Date: 2026-12-03
- Deciders: Product Owner, 3D Asset Pipeline, Security, Privacy & Licensing

## Context

The app needs accurate, free-to-use male and female 3D anatomy that we may modify and redistribute.

## Options

| Source                                                       | Coverage                                    | Licence                       |
| ------------------------------------------------------------ | ------------------------------------------- | ----------------------------- |
| BodyParts3D (DBCLS)                                          | Full male body, about 1,500+ parts, FMA IDs | CC BY 4.0 (since 25 Feb 2025) |
| Human Reference Atlas "Body, Female" and organ sets (HuBMAP) | Female body and organs                      | CC BY 4.0                     |
| Z-Anatomy                                                    | Built on BodyParts3D, extra work            | CC BY-SA 4.0                  |
| Paid or NC/ND models                                         | Varies                                      | Not allowed                   |

## Decision

- Male: BodyParts3D.
- Female: Human Reference Atlas "Body, Female" plus organ sets.
- Z-Anatomy only where its CC BY-SA terms are acceptable for that part (share-alike applies to derived models).
- Gaps an artist must model: vulva, female urethra, ovarian vessels (to be confirmed during processing).

## Consequences

- Every source, version, download date and licence is recorded in `asset-pipeline/sources.md`, and credits in `asset-pipeline/licences/CREDITS.md` are shown in the app.
- FMA IDs become our structure IDs (`FMA:<number>`), so content and meshes join cleanly.
- All medical content stays draft until the human anatomy expert approves it.
- Raw and built data are never committed to git.
