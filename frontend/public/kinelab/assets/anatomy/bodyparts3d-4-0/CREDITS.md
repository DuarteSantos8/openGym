# BodyParts3D reference pack

BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International

- Original distributor and licence: https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html
- Creative Commons licence: https://creativecommons.org/licenses/by/4.0/
- Publisher clarification of stale OBJ licence headers, 26 November 2026: https://dbarchive.biosciencedbc.jp/update_histories/180
- Source release and tables: https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/README_e.html
- Original publication: Mitsuhashi et al., *BodyParts3D: 3D structure database for anatomical concepts*, DOI https://doi.org/10.1093/nar/gkn613

## Content and modifications

This pack contains 32 selected original structures from BodyParts3D geometry
release 4.0 (19 June 2013), ISA `obj_99` archive. It is a generic male reference,
not a scan of the person using KineLab. The source atlas combines MRI-derived
geometry with anatomically authored details. The publisher's reduced geometry
is retained without additional decimation.

KineLab converts each original OBJ into one self-contained GLB2, retaining all
source vertices and triangles. Source coordinates explicitly declared in
millimetres become Y-up metres using `[x, y, z] → [x, z, -y] / 1000`. The source
origin and left/right labels are retained. Vertex normals and simple display
materials are generated for rendering. Small float32 rounding is documented in
`asset-metadata.json`. No individual fitting, joint-axis inference, simulated
muscle deformation or clinical measurement is added by this conversion.

The selection covers elbow and knee reference regions on both sides. It does
not include every muscle, tendon, ligament, cartilage surface or joint tissue.
Selected structures retain the source's anatomical names and identifiers.
Original shape relationships, including source-authored bilateral similarities,
are not evidence that left and right anatomy were independently measured.

## Qualification

Engineering checks cover source identity, licence evidence, hashes, units,
laterality, topology, bounds and conversion preservation. Anatomical expert
review and clinical qualification remain pending. A geometry conversion error
bound is not an anatomical or camera-angle error bound.

Educational anatomical reference. The generic model does not show your imaged
internal anatomy. Highlighting indicates anatomical relevance, not measured
activation, force or injury. Clinical decisions require appropriate assessment
and clinician judgment.

No endorsement by the original authors or distributor is implied.
