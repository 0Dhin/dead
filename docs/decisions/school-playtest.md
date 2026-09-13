# Optional School playtest

Requested: add the complete tested School build to Dead so friends can open it.
Based on origin/main 33a89f8, including the merged startup improvements.

The map, fixtures, scooter and avatar posing remain content. The site assembly
selects the School bootstrap and ground-level spawn for ?map=school in solo,
using the existing bootstrap/spawn seams. This necessary site/main.ts change
crosses the framework boundary within the requested repository integration;
no engine, server, network protocol or default-world changes are needed.

The existing GLB exceeds GitHub's single-file limit and the host's asset limit.
Its unchanged embedded images and geometry are extracted into standard glTF
resources under site/public/school. Only the School link fetches these resources.
The normal map keeps its bootstrap, terrain, population and entry flow.

School is a solo sandbox for testing movement, guns and map interactions.
Doors/windows and the scooter retain their existing sequenced interaction lanes.
The optional horde parameter supplies up to twelve outdoor combat targets;
the original arena's survival director is not used on the School campus.

Do not merge or deploy automatically. Share the branch/PR for review and testing.
