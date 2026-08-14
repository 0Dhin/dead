# Drop a VRM here to test the avatar retarget

Put a humanoid `.vrm` file in this folder (default name `avatar.vrm`), then
open the playground with `?avatar`:

    http://localhost:5173/?avatar                 # loads /avatar.vrm
    http://localhost:5173/?avatar=/myAvatar.vrm   # a specific file
    http://localhost:5173/?avatar&scale=1.1       # fit scale if proportions are off
    http://localhost:5173/?avatar&faceYaw=3.14159 # flip facing if it's backwards

The avatar retargets the SAME procedural animation the prim pawn runs, so
walk / run / jump / crouch to see it move. Both VRM 0.0 and 1.0 work
(three-vrm normalizes them). `.vrm` files are gitignored here — they're
usually licensed assets, so they don't get committed by accident.
