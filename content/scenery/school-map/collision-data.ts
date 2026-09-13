// Static map only. Doors and window sashes have their own moving colliders.
export const COLLISION_BOXES: readonly (readonly [number,number,number,number,number,number])[] = [
  [-24,0,7.9,-23.35,1.05,8.1], // South facade
  [-24,1.05,7.9,-23.35,2.9,8.1], // South facade
  [-24,2.9,7.9,-23.35,3.36,8.1], // South facade
  [-23.35,0,7.9,-16.65,1.05,8.1], // South facade
  [-23.35,2.9,7.9,-16.65,3.36,8.1], // South facade
  [-16.65,0,7.9,-16,1.05,8.1], // South facade
  [-16.65,1.05,7.9,-16,2.9,8.1], // South facade
  [-16.65,2.9,7.9,-16,3.36,8.1], // South facade
  [-24,0,-1.1,-23.55,1.25,-0.9], // Classroom corridor wall
  [-24,1.25,-1.1,-23.55,2.35,-0.9], // Classroom corridor wall
  [-24,2.35,-1.1,-23.55,2.9,-0.9], // Classroom corridor wall
  [-24,2.9,-1.1,-23.55,3.36,-0.9], // Classroom corridor wall
  [-23.55,2.35,-1.1,-22.05,2.9,-0.9], // Classroom corridor wall
  [-23.55,2.9,-1.1,-22.05,3.36,-0.9], // Classroom corridor wall
  [-22.05,0,-1.1,-21.75,1.25,-0.9], // Classroom corridor wall
  [-22.05,1.25,-1.1,-21.75,2.35,-0.9], // Classroom corridor wall
  [-22.05,2.35,-1.1,-21.75,2.9,-0.9], // Classroom corridor wall
  [-22.05,2.9,-1.1,-21.75,3.36,-0.9], // Classroom corridor wall
  [-21.75,0,-1.1,-18.25,1.25,-0.9], // Classroom corridor wall
  [-21.75,2.9,-1.1,-18.25,3.36,-0.9], // Classroom corridor wall
  [-18.25,0,-1.1,-17.95,1.25,-0.9], // Classroom corridor wall
  [-18.25,1.25,-1.1,-17.95,2.35,-0.9], // Classroom corridor wall
  [-18.25,2.35,-1.1,-17.95,2.9,-0.9], // Classroom corridor wall
  [-18.25,2.9,-1.1,-17.95,3.36,-0.9], // Classroom corridor wall
  [-17.95,2.35,-1.1,-16.45,2.9,-0.9], // Classroom corridor wall
  [-17.95,2.9,-1.1,-16.45,3.36,-0.9], // Classroom corridor wall
  [-16.45,0,-1.1,-16,1.25,-0.9], // Classroom corridor wall
  [-16.45,1.25,-1.1,-16,2.35,-0.9], // Classroom corridor wall
  [-16.45,2.35,-1.1,-16,2.9,-0.9], // Classroom corridor wall
  [-16.45,2.9,-1.1,-16,3.36,-0.9], // Classroom corridor wall
  [-24.1,0,-1,-23.9,3.36,8], // West room end
  [-16.1,0,-1,-15.9,3.36,8], // Room partition
  [-24,0,-4.1,-21,3.36,-3.9], // Corridor courtyard facade
  [-18,0,-4.1,-16,3.36,-3.9], // Corridor courtyard facade
  [-16,0,7.9,-15.35,1.05,8.1], // South facade
  [-16,1.05,7.9,-15.35,2.9,8.1], // South facade
  [-16,2.9,7.9,-15.35,3.36,8.1], // South facade
  [-15.35,0,7.9,-8.65,1.05,8.1], // South facade
  [-15.35,2.9,7.9,-8.65,3.36,8.1], // South facade
  [-8.65,0,7.9,-8,1.05,8.1], // South facade
  [-8.65,1.05,7.9,-8,2.9,8.1], // South facade
  [-8.65,2.9,7.9,-8,3.36,8.1], // South facade
  [-16,0,-1.1,-15.55,1.25,-0.9], // Classroom corridor wall
  [-16,1.25,-1.1,-15.55,2.35,-0.9], // Classroom corridor wall
  [-16,2.35,-1.1,-15.55,2.9,-0.9], // Classroom corridor wall
  [-16,2.9,-1.1,-15.55,3.36,-0.9], // Classroom corridor wall
  [-15.55,2.35,-1.1,-14.05,2.9,-0.9], // Classroom corridor wall
  [-15.55,2.9,-1.1,-14.05,3.36,-0.9], // Classroom corridor wall
  [-14.05,0,-1.1,-13.75,1.25,-0.9], // Classroom corridor wall
  [-14.05,1.25,-1.1,-13.75,2.35,-0.9], // Classroom corridor wall
  [-14.05,2.35,-1.1,-13.75,2.9,-0.9], // Classroom corridor wall
  [-14.05,2.9,-1.1,-13.75,3.36,-0.9], // Classroom corridor wall
  [-13.75,0,-1.1,-10.25,1.25,-0.9], // Classroom corridor wall
  [-13.75,2.9,-1.1,-10.25,3.36,-0.9], // Classroom corridor wall
  [-10.25,0,-1.1,-9.95,1.25,-0.9], // Classroom corridor wall
  [-10.25,1.25,-1.1,-9.95,2.35,-0.9], // Classroom corridor wall
  [-10.25,2.35,-1.1,-9.95,2.9,-0.9], // Classroom corridor wall
  [-10.25,2.9,-1.1,-9.95,3.36,-0.9], // Classroom corridor wall
  [-9.95,2.35,-1.1,-8.45,2.9,-0.9], // Classroom corridor wall
  [-9.95,2.9,-1.1,-8.45,3.36,-0.9], // Classroom corridor wall
  [-8.45,0,-1.1,-8,1.25,-0.9], // Classroom corridor wall
  [-8.45,1.25,-1.1,-8,2.35,-0.9], // Classroom corridor wall
  [-8.45,2.35,-1.1,-8,2.9,-0.9], // Classroom corridor wall
  [-8.45,2.9,-1.1,-8,3.36,-0.9], // Classroom corridor wall
  [-8.1,0,-1,-7.9,3.36,8], // Room partition
  [-16,0,-4.1,-15.4,1.1,-3.9], // Corridor courtyard facade
  [-16,1.1,-4.1,-15.4,2.9,-3.9], // Corridor courtyard facade
  [-16,2.9,-4.1,-15.4,3.36,-3.9], // Corridor courtyard facade
  [-15.4,0,-4.1,-8.6,1.1,-3.9], // Corridor courtyard facade
  [-15.4,2.9,-4.1,-8.6,3.36,-3.9], // Corridor courtyard facade
  [-8.6,0,-4.1,-8,1.1,-3.9], // Corridor courtyard facade
  [-8.6,1.1,-4.1,-8,2.9,-3.9], // Corridor courtyard facade
  [-8.6,2.9,-4.1,-8,3.36,-3.9], // Corridor courtyard facade
  [-8,0,7.9,-5.65,2.65,8.1], // Entrance facade
  [-8,2.65,7.9,-5.65,3.36,8.1], // Entrance facade
  [-5.65,2.65,7.9,-2.35,3.36,8.1], // Entrance facade
  [-2.35,0,7.9,0,2.65,8.1], // Entrance facade
  [-2.35,2.65,7.9,0,3.36,8.1], // Entrance facade
  [-5.65,2.38,7.9,-2.35,2.65,8.1], // Continuous door header
  [-8,0,-1.1,-5.8,2.9,-0.9], // Lobby to corridor
  [-8,2.9,-1.1,-5.8,3.36,-0.9], // Lobby to corridor
  [-5.8,2.9,-1.1,-2.2,3.36,-0.9], // Lobby to corridor
  [-2.2,0,-1.1,0,2.9,-0.9], // Lobby to corridor
  [-2.2,2.9,-1.1,0,3.36,-0.9], // Lobby to corridor
  [-7.575,0.09,6.11,-7.125,0.47,6.89], // Shoe locker shell
  [-7.575,0.09,5.29,-7.125,0.47,6.07], // Shoe locker shell
  [-7.575,0.09,4.47,-7.125,0.47,5.25], // Shoe locker shell
  [-7.575,0.09,3.65,-7.125,0.47,4.43], // Shoe locker shell
  [-7.575,0.09,2.83,-7.125,0.47,3.61], // Shoe locker shell
  [-7.575,0.09,2.01,-7.125,0.47,2.79], // Shoe locker shell
  [-7.575,0.09,1.19,-7.125,0.47,1.97], // Shoe locker shell
  [-7.575,0.49,6.11,-7.125,0.87,6.89], // Shoe locker shell
  [-7.575,0.49,5.29,-7.125,0.87,6.07], // Shoe locker shell
  [-7.575,0.49,4.47,-7.125,0.87,5.25], // Shoe locker shell
  [-7.575,0.49,3.65,-7.125,0.87,4.43], // Shoe locker shell
  [-7.575,0.49,2.83,-7.125,0.87,3.61], // Shoe locker shell
  [-7.575,0.49,2.01,-7.125,0.87,2.79], // Shoe locker shell
  [-7.575,0.49,1.19,-7.125,0.87,1.97], // Shoe locker shell
  [-7.575,0.89,6.11,-7.125,1.27,6.89], // Shoe locker shell
  [-7.575,0.89,5.29,-7.125,1.27,6.07], // Shoe locker shell
  [-7.575,0.89,4.47,-7.125,1.27,5.25], // Shoe locker shell
  [-7.575,0.89,3.65,-7.125,1.27,4.43], // Shoe locker shell
  [-7.575,0.89,2.83,-7.125,1.27,3.61], // Shoe locker shell
  [-7.575,0.89,2.01,-7.125,1.27,2.79], // Shoe locker shell
  [-7.575,0.89,1.19,-7.125,1.27,1.97], // Shoe locker shell
  [-7.575,1.29,6.11,-7.125,1.67,6.89], // Shoe locker shell
  [-7.575,1.29,5.29,-7.125,1.67,6.07], // Shoe locker shell
  [-7.575,1.29,4.47,-7.125,1.67,5.25], // Shoe locker shell
  [-7.575,1.29,3.65,-7.125,1.67,4.43], // Shoe locker shell
  [-7.575,1.29,2.83,-7.125,1.67,3.61], // Shoe locker shell
  [-7.575,1.29,2.01,-7.125,1.67,2.79], // Shoe locker shell
  [-7.575,1.29,1.19,-7.125,1.67,1.97], // Shoe locker shell
  [-0.875,0.09,6.11,-0.425,0.47,6.89], // Shoe locker shell
  [-0.875,0.09,5.29,-0.425,0.47,6.07], // Shoe locker shell
  [-0.875,0.09,4.47,-0.425,0.47,5.25], // Shoe locker shell
  [-0.875,0.09,3.65,-0.425,0.47,4.43], // Shoe locker shell
  [-0.875,0.09,2.83,-0.425,0.47,3.61], // Shoe locker shell
  [-0.875,0.09,2.01,-0.425,0.47,2.79], // Shoe locker shell
  [-0.875,0.09,1.19,-0.425,0.47,1.97], // Shoe locker shell
  [-0.875,0.49,6.11,-0.425,0.87,6.89], // Shoe locker shell
  [-0.875,0.49,5.29,-0.425,0.87,6.07], // Shoe locker shell
  [-0.875,0.49,4.47,-0.425,0.87,5.25], // Shoe locker shell
  [-0.875,0.49,3.65,-0.425,0.87,4.43], // Shoe locker shell
  [-0.875,0.49,2.83,-0.425,0.87,3.61], // Shoe locker shell
  [-0.875,0.49,2.01,-0.425,0.87,2.79], // Shoe locker shell
  [-0.875,0.49,1.19,-0.425,0.87,1.97], // Shoe locker shell
  [-0.875,0.89,6.11,-0.425,1.27,6.89], // Shoe locker shell
  [-0.875,0.89,5.29,-0.425,1.27,6.07], // Shoe locker shell
  [-0.875,0.89,4.47,-0.425,1.27,5.25], // Shoe locker shell
  [-0.875,0.89,3.65,-0.425,1.27,4.43], // Shoe locker shell
  [-0.875,0.89,2.83,-0.425,1.27,3.61], // Shoe locker shell
  [-0.875,0.89,2.01,-0.425,1.27,2.79], // Shoe locker shell
  [-0.875,0.89,1.19,-0.425,1.27,1.97], // Shoe locker shell
  [-0.875,1.29,6.11,-0.425,1.67,6.89], // Shoe locker shell
  [-0.875,1.29,5.29,-0.425,1.67,6.07], // Shoe locker shell
  [-0.875,1.29,4.47,-0.425,1.67,5.25], // Shoe locker shell
  [-0.875,1.29,3.65,-0.425,1.67,4.43], // Shoe locker shell
  [-0.875,1.29,2.83,-0.425,1.67,3.61], // Shoe locker shell
  [-0.875,1.29,2.01,-0.425,1.67,2.79], // Shoe locker shell
  [-0.875,1.29,1.19,-0.425,1.67,1.97], // Shoe locker shell
  [-0.1,0,-1,0.1,3.36,8], // Room partition
  [-8,0,-4.1,-7.4,1.1,-3.9], // Corridor courtyard facade
  [-8,1.1,-4.1,-7.4,2.9,-3.9], // Corridor courtyard facade
  [-8,2.9,-4.1,-7.4,3.36,-3.9], // Corridor courtyard facade
  [-7.4,0,-4.1,-0.6,1.1,-3.9], // Corridor courtyard facade
  [-7.4,2.9,-4.1,-0.6,3.36,-3.9], // Corridor courtyard facade
  [-0.6,0,-4.1,0,1.1,-3.9], // Corridor courtyard facade
  [-0.6,1.1,-4.1,0,2.9,-3.9], // Corridor courtyard facade
  [-0.6,2.9,-4.1,0,3.36,-3.9], // Corridor courtyard facade
  [0,0,7.9,0.65,1.05,8.1], // South facade
  [0,1.05,7.9,0.65,2.9,8.1], // South facade
  [0,2.9,7.9,0.65,3.36,8.1], // South facade
  [0.65,0,7.9,7.35,1.05,8.1], // South facade
  [0.65,2.9,7.9,7.35,3.36,8.1], // South facade
  [7.35,0,7.9,8,1.05,8.1], // South facade
  [7.35,1.05,7.9,8,2.9,8.1], // South facade
  [7.35,2.9,7.9,8,3.36,8.1], // South facade
  [0,0,-1.1,0.45,1.25,-0.9], // Classroom corridor wall
  [0,1.25,-1.1,0.45,2.35,-0.9], // Classroom corridor wall
  [0,2.35,-1.1,0.45,2.9,-0.9], // Classroom corridor wall
  [0,2.9,-1.1,0.45,3.36,-0.9], // Classroom corridor wall
  [0.45,2.35,-1.1,1.95,2.9,-0.9], // Classroom corridor wall
  [0.45,2.9,-1.1,1.95,3.36,-0.9], // Classroom corridor wall
  [1.95,0,-1.1,2.25,1.25,-0.9], // Classroom corridor wall
  [1.95,1.25,-1.1,2.25,2.35,-0.9], // Classroom corridor wall
  [1.95,2.35,-1.1,2.25,2.9,-0.9], // Classroom corridor wall
  [1.95,2.9,-1.1,2.25,3.36,-0.9], // Classroom corridor wall
  [2.25,0,-1.1,5.75,1.25,-0.9], // Classroom corridor wall
  [2.25,2.9,-1.1,5.75,3.36,-0.9], // Classroom corridor wall
  [5.75,0,-1.1,6.05,1.25,-0.9], // Classroom corridor wall
  [5.75,1.25,-1.1,6.05,2.35,-0.9], // Classroom corridor wall
  [5.75,2.35,-1.1,6.05,2.9,-0.9], // Classroom corridor wall
  [5.75,2.9,-1.1,6.05,3.36,-0.9], // Classroom corridor wall
  [6.05,2.35,-1.1,7.55,2.9,-0.9], // Classroom corridor wall
  [6.05,2.9,-1.1,7.55,3.36,-0.9], // Classroom corridor wall
  [7.55,0,-1.1,8,1.25,-0.9], // Classroom corridor wall
  [7.55,1.25,-1.1,8,2.35,-0.9], // Classroom corridor wall
  [7.55,2.35,-1.1,8,2.9,-0.9], // Classroom corridor wall
  [7.55,2.9,-1.1,8,3.36,-0.9], // Classroom corridor wall
  [7.9,0,-1,8.1,3.36,8], // Room partition
  [0,0,-4.1,2.9,2.4,-3.9], // Corridor courtyard facade
  [0,2.4,-4.1,2.9,3.36,-3.9], // Corridor courtyard facade
  [2.9,2.4,-4.1,5.1,3.36,-3.9], // Corridor courtyard facade
  [5.1,0,-4.1,8,2.4,-3.9], // Corridor courtyard facade
  [5.1,2.4,-4.1,8,3.36,-3.9], // Corridor courtyard facade
  [8,0,7.9,8.65,1.05,8.1], // South facade
  [8,1.05,7.9,8.65,2.9,8.1], // South facade
  [8,2.9,7.9,8.65,3.36,8.1], // South facade
  [8.65,0,7.9,15.35,1.05,8.1], // South facade
  [8.65,2.9,7.9,15.35,3.36,8.1], // South facade
  [15.35,0,7.9,16,1.05,8.1], // South facade
  [15.35,1.05,7.9,16,2.9,8.1], // South facade
  [15.35,2.9,7.9,16,3.36,8.1], // South facade
  [8,0,-1.1,8.45,1.25,-0.9], // Classroom corridor wall
  [8,1.25,-1.1,8.45,2.35,-0.9], // Classroom corridor wall
  [8,2.35,-1.1,8.45,2.9,-0.9], // Classroom corridor wall
  [8,2.9,-1.1,8.45,3.36,-0.9], // Classroom corridor wall
  [8.45,2.35,-1.1,9.95,2.9,-0.9], // Classroom corridor wall
  [8.45,2.9,-1.1,9.95,3.36,-0.9], // Classroom corridor wall
  [9.95,0,-1.1,10.25,1.25,-0.9], // Classroom corridor wall
  [9.95,1.25,-1.1,10.25,2.35,-0.9], // Classroom corridor wall
  [9.95,2.35,-1.1,10.25,2.9,-0.9], // Classroom corridor wall
  [9.95,2.9,-1.1,10.25,3.36,-0.9], // Classroom corridor wall
  [10.25,0,-1.1,13.75,1.25,-0.9], // Classroom corridor wall
  [10.25,2.9,-1.1,13.75,3.36,-0.9], // Classroom corridor wall
  [13.75,0,-1.1,14.05,1.25,-0.9], // Classroom corridor wall
  [13.75,1.25,-1.1,14.05,2.35,-0.9], // Classroom corridor wall
  [13.75,2.35,-1.1,14.05,2.9,-0.9], // Classroom corridor wall
  [13.75,2.9,-1.1,14.05,3.36,-0.9], // Classroom corridor wall
  [14.05,2.35,-1.1,15.55,2.9,-0.9], // Classroom corridor wall
  [14.05,2.9,-1.1,15.55,3.36,-0.9], // Classroom corridor wall
  [15.55,0,-1.1,16,1.25,-0.9], // Classroom corridor wall
  [15.55,1.25,-1.1,16,2.35,-0.9], // Classroom corridor wall
  [15.55,2.35,-1.1,16,2.9,-0.9], // Classroom corridor wall
  [15.55,2.9,-1.1,16,3.36,-0.9], // Classroom corridor wall
  [15.9,0,-1,16.1,3.36,8], // Room partition
  [8,0,-4.1,8.6,1.1,-3.9], // Corridor courtyard facade
  [8,1.1,-4.1,8.6,2.9,-3.9], // Corridor courtyard facade
  [8,2.9,-4.1,8.6,3.36,-3.9], // Corridor courtyard facade
  [8.6,0,-4.1,15.4,1.1,-3.9], // Corridor courtyard facade
  [8.6,2.9,-4.1,15.4,3.36,-3.9], // Corridor courtyard facade
  [15.4,0,-4.1,16,1.1,-3.9], // Corridor courtyard facade
  [15.4,1.1,-4.1,16,2.9,-3.9], // Corridor courtyard facade
  [15.4,2.9,-4.1,16,3.36,-3.9], // Corridor courtyard facade
  [16,0,7.9,16.65,1.05,8.1], // South facade
  [16,1.05,7.9,16.65,2.9,8.1], // South facade
  [16,2.9,7.9,16.65,3.36,8.1], // South facade
  [16.65,0,7.9,23.35,1.05,8.1], // South facade
  [16.65,2.9,7.9,23.35,3.36,8.1], // South facade
  [23.35,0,7.9,24,1.05,8.1], // South facade
  [23.35,1.05,7.9,24,2.9,8.1], // South facade
  [23.35,2.9,7.9,24,3.36,8.1], // South facade
  [16,0,-1.1,16.45,1.25,-0.9], // Classroom corridor wall
  [16,1.25,-1.1,16.45,2.35,-0.9], // Classroom corridor wall
  [16,2.35,-1.1,16.45,2.9,-0.9], // Classroom corridor wall
  [16,2.9,-1.1,16.45,3.36,-0.9], // Classroom corridor wall
  [16.45,2.35,-1.1,17.95,2.9,-0.9], // Classroom corridor wall
  [16.45,2.9,-1.1,17.95,3.36,-0.9], // Classroom corridor wall
  [17.95,0,-1.1,18.25,1.25,-0.9], // Classroom corridor wall
  [17.95,1.25,-1.1,18.25,2.35,-0.9], // Classroom corridor wall
  [17.95,2.35,-1.1,18.25,2.9,-0.9], // Classroom corridor wall
  [17.95,2.9,-1.1,18.25,3.36,-0.9], // Classroom corridor wall
  [18.25,0,-1.1,21.75,1.25,-0.9], // Classroom corridor wall
  [18.25,2.9,-1.1,21.75,3.36,-0.9], // Classroom corridor wall
  [21.75,0,-1.1,22.05,1.25,-0.9], // Classroom corridor wall
  [21.75,1.25,-1.1,22.05,2.35,-0.9], // Classroom corridor wall
  [21.75,2.35,-1.1,22.05,2.9,-0.9], // Classroom corridor wall
  [21.75,2.9,-1.1,22.05,3.36,-0.9], // Classroom corridor wall
  [22.05,2.35,-1.1,23.55,2.9,-0.9], // Classroom corridor wall
  [22.05,2.9,-1.1,23.55,3.36,-0.9], // Classroom corridor wall
  [23.55,0,-1.1,24,1.25,-0.9], // Classroom corridor wall
  [23.55,1.25,-1.1,24,2.35,-0.9], // Classroom corridor wall
  [23.55,2.35,-1.1,24,2.9,-0.9], // Classroom corridor wall
  [23.55,2.9,-1.1,24,3.36,-0.9], // Classroom corridor wall
  [23.9,0,-1,24.1,3.36,8], // Room partition
  [16,0,-4.1,16.6,1.1,-3.9], // Corridor courtyard facade
  [16,1.1,-4.1,16.6,2.9,-3.9], // Corridor courtyard facade
  [16,2.9,-4.1,16.6,3.36,-3.9], // Corridor courtyard facade
  [16.6,0,-4.1,23.4,1.1,-3.9], // Corridor courtyard facade
  [16.6,2.9,-4.1,23.4,3.36,-3.9], // Corridor courtyard facade
  [23.4,0,-4.1,24,1.1,-3.9], // Corridor courtyard facade
  [23.4,1.1,-4.1,24,2.9,-3.9], // Corridor courtyard facade
  [23.4,2.9,-4.1,24,3.36,-3.9], // Corridor courtyard facade
  [15.65,0.145,-3.9,16.35,1.295,-3.6], // Fire cabinet
  [-24,3.6,7.9,-23.35,4.65,8.1], // South facade
  [-24,4.65,7.9,-23.35,6.5,8.1], // South facade
  [-24,6.5,7.9,-23.35,6.96,8.1], // South facade
  [-23.35,3.6,7.9,-16.65,4.65,8.1], // South facade
  [-23.35,6.5,7.9,-16.65,6.96,8.1], // South facade
  [-16.65,3.6,7.9,-16,4.65,8.1], // South facade
  [-16.65,4.65,7.9,-16,6.5,8.1], // South facade
  [-16.65,6.5,7.9,-16,6.96,8.1], // South facade
  [-24,3.6,-1.1,-23.55,4.85,-0.9], // Classroom corridor wall
  [-24,4.85,-1.1,-23.55,5.95,-0.9], // Classroom corridor wall
  [-24,5.95,-1.1,-23.55,6.5,-0.9], // Classroom corridor wall
  [-24,6.5,-1.1,-23.55,6.96,-0.9], // Classroom corridor wall
  [-23.55,5.95,-1.1,-22.05,6.5,-0.9], // Classroom corridor wall
  [-23.55,6.5,-1.1,-22.05,6.96,-0.9], // Classroom corridor wall
  [-22.05,3.6,-1.1,-21.75,4.85,-0.9], // Classroom corridor wall
  [-22.05,4.85,-1.1,-21.75,5.95,-0.9], // Classroom corridor wall
  [-22.05,5.95,-1.1,-21.75,6.5,-0.9], // Classroom corridor wall
  [-22.05,6.5,-1.1,-21.75,6.96,-0.9], // Classroom corridor wall
  [-21.75,3.6,-1.1,-18.25,4.85,-0.9], // Classroom corridor wall
  [-21.75,6.5,-1.1,-18.25,6.96,-0.9], // Classroom corridor wall
  [-18.25,3.6,-1.1,-17.95,4.85,-0.9], // Classroom corridor wall
  [-18.25,4.85,-1.1,-17.95,5.95,-0.9], // Classroom corridor wall
  [-18.25,5.95,-1.1,-17.95,6.5,-0.9], // Classroom corridor wall
  [-18.25,6.5,-1.1,-17.95,6.96,-0.9], // Classroom corridor wall
  [-17.95,5.95,-1.1,-16.45,6.5,-0.9], // Classroom corridor wall
  [-17.95,6.5,-1.1,-16.45,6.96,-0.9], // Classroom corridor wall
  [-16.45,3.6,-1.1,-16,4.85,-0.9], // Classroom corridor wall
  [-16.45,4.85,-1.1,-16,5.95,-0.9], // Classroom corridor wall
  [-16.45,5.95,-1.1,-16,6.5,-0.9], // Classroom corridor wall
  [-16.45,6.5,-1.1,-16,6.96,-0.9], // Classroom corridor wall
  [-24.1,3.6,-1,-23.9,6.96,8], // West room end
  [-16.1,3.6,-1,-15.9,6.96,8], // Room partition
  [-24,3.6,-4.1,-21,6.96,-3.9], // Corridor courtyard facade
  [-18,3.6,-4.1,-16,6.96,-3.9], // Corridor courtyard facade
  [-16,3.6,7.9,-15.35,4.65,8.1], // South facade
  [-16,4.65,7.9,-15.35,6.5,8.1], // South facade
  [-16,6.5,7.9,-15.35,6.96,8.1], // South facade
  [-15.35,3.6,7.9,-8.65,4.65,8.1], // South facade
  [-15.35,6.5,7.9,-8.65,6.96,8.1], // South facade
  [-8.65,3.6,7.9,-8,4.65,8.1], // South facade
  [-8.65,4.65,7.9,-8,6.5,8.1], // South facade
  [-8.65,6.5,7.9,-8,6.96,8.1], // South facade
  [-16,3.6,-1.1,-15.55,4.85,-0.9], // Classroom corridor wall
  [-16,4.85,-1.1,-15.55,5.95,-0.9], // Classroom corridor wall
  [-16,5.95,-1.1,-15.55,6.5,-0.9], // Classroom corridor wall
  [-16,6.5,-1.1,-15.55,6.96,-0.9], // Classroom corridor wall
  [-15.55,5.95,-1.1,-14.05,6.5,-0.9], // Classroom corridor wall
  [-15.55,6.5,-1.1,-14.05,6.96,-0.9], // Classroom corridor wall
  [-14.05,3.6,-1.1,-13.75,4.85,-0.9], // Classroom corridor wall
  [-14.05,4.85,-1.1,-13.75,5.95,-0.9], // Classroom corridor wall
  [-14.05,5.95,-1.1,-13.75,6.5,-0.9], // Classroom corridor wall
  [-14.05,6.5,-1.1,-13.75,6.96,-0.9], // Classroom corridor wall
  [-13.75,3.6,-1.1,-10.25,4.85,-0.9], // Classroom corridor wall
  [-13.75,6.5,-1.1,-10.25,6.96,-0.9], // Classroom corridor wall
  [-10.25,3.6,-1.1,-9.95,4.85,-0.9], // Classroom corridor wall
  [-10.25,4.85,-1.1,-9.95,5.95,-0.9], // Classroom corridor wall
  [-10.25,5.95,-1.1,-9.95,6.5,-0.9], // Classroom corridor wall
  [-10.25,6.5,-1.1,-9.95,6.96,-0.9], // Classroom corridor wall
  [-9.95,5.95,-1.1,-8.45,6.5,-0.9], // Classroom corridor wall
  [-9.95,6.5,-1.1,-8.45,6.96,-0.9], // Classroom corridor wall
  [-8.45,3.6,-1.1,-8,4.85,-0.9], // Classroom corridor wall
  [-8.45,4.85,-1.1,-8,5.95,-0.9], // Classroom corridor wall
  [-8.45,5.95,-1.1,-8,6.5,-0.9], // Classroom corridor wall
  [-8.45,6.5,-1.1,-8,6.96,-0.9], // Classroom corridor wall
  [-8.1,3.6,-1,-7.9,6.96,8], // Room partition
  [-16,3.6,-4.1,-15.4,4.7,-3.9], // Corridor courtyard facade
  [-16,4.7,-4.1,-15.4,6.5,-3.9], // Corridor courtyard facade
  [-16,6.5,-4.1,-15.4,6.96,-3.9], // Corridor courtyard facade
  [-15.4,3.6,-4.1,-8.6,4.7,-3.9], // Corridor courtyard facade
  [-15.4,6.5,-4.1,-8.6,6.96,-3.9], // Corridor courtyard facade
  [-8.6,3.6,-4.1,-8,4.7,-3.9], // Corridor courtyard facade
  [-8.6,4.7,-4.1,-8,6.5,-3.9], // Corridor courtyard facade
  [-8.6,6.5,-4.1,-8,6.96,-3.9], // Corridor courtyard facade
  [-8,3.6,7.9,-7.35,4.65,8.1], // South facade
  [-8,4.65,7.9,-7.35,6.5,8.1], // South facade
  [-8,6.5,7.9,-7.35,6.96,8.1], // South facade
  [-7.35,3.6,7.9,-0.65,4.65,8.1], // South facade
  [-7.35,6.5,7.9,-0.65,6.96,8.1], // South facade
  [-0.65,3.6,7.9,0,4.65,8.1], // South facade
  [-0.65,4.65,7.9,0,6.5,8.1], // South facade
  [-0.65,6.5,7.9,0,6.96,8.1], // South facade
  [-8,3.6,-1.1,-7.55,4.85,-0.9], // Classroom corridor wall
  [-8,4.85,-1.1,-7.55,5.95,-0.9], // Classroom corridor wall
  [-8,5.95,-1.1,-7.55,6.5,-0.9], // Classroom corridor wall
  [-8,6.5,-1.1,-7.55,6.96,-0.9], // Classroom corridor wall
  [-7.55,5.95,-1.1,-6.05,6.5,-0.9], // Classroom corridor wall
  [-7.55,6.5,-1.1,-6.05,6.96,-0.9], // Classroom corridor wall
  [-6.05,3.6,-1.1,-5.75,4.85,-0.9], // Classroom corridor wall
  [-6.05,4.85,-1.1,-5.75,5.95,-0.9], // Classroom corridor wall
  [-6.05,5.95,-1.1,-5.75,6.5,-0.9], // Classroom corridor wall
  [-6.05,6.5,-1.1,-5.75,6.96,-0.9], // Classroom corridor wall
  [-5.75,3.6,-1.1,-2.25,4.85,-0.9], // Classroom corridor wall
  [-5.75,6.5,-1.1,-2.25,6.96,-0.9], // Classroom corridor wall
  [-2.25,3.6,-1.1,-1.95,4.85,-0.9], // Classroom corridor wall
  [-2.25,4.85,-1.1,-1.95,5.95,-0.9], // Classroom corridor wall
  [-2.25,5.95,-1.1,-1.95,6.5,-0.9], // Classroom corridor wall
  [-2.25,6.5,-1.1,-1.95,6.96,-0.9], // Classroom corridor wall
  [-1.95,5.95,-1.1,-0.45,6.5,-0.9], // Classroom corridor wall
  [-1.95,6.5,-1.1,-0.45,6.96,-0.9], // Classroom corridor wall
  [-0.45,3.6,-1.1,0,4.85,-0.9], // Classroom corridor wall
  [-0.45,4.85,-1.1,0,5.95,-0.9], // Classroom corridor wall
  [-0.45,5.95,-1.1,0,6.5,-0.9], // Classroom corridor wall
  [-0.45,6.5,-1.1,0,6.96,-0.9], // Classroom corridor wall
  [-0.1,3.6,-1,0.1,6.96,8], // Room partition
  [-8,3.6,-4.1,-7.4,4.7,-3.9], // Corridor courtyard facade
  [-8,4.7,-4.1,-7.4,6.5,-3.9], // Corridor courtyard facade
  [-8,6.5,-4.1,-7.4,6.96,-3.9], // Corridor courtyard facade
  [-7.4,3.6,-4.1,-0.6,4.7,-3.9], // Corridor courtyard facade
  [-7.4,6.5,-4.1,-0.6,6.96,-3.9], // Corridor courtyard facade
  [-0.6,3.6,-4.1,0,4.7,-3.9], // Corridor courtyard facade
  [-0.6,4.7,-4.1,0,6.5,-3.9], // Corridor courtyard facade
  [-0.6,6.5,-4.1,0,6.96,-3.9], // Corridor courtyard facade
  [0,3.6,7.9,0.65,4.65,8.1], // South facade
  [0,4.65,7.9,0.65,6.5,8.1], // South facade
  [0,6.5,7.9,0.65,6.96,8.1], // South facade
  [0.65,3.6,7.9,7.35,4.65,8.1], // South facade
  [0.65,6.5,7.9,7.35,6.96,8.1], // South facade
  [7.35,3.6,7.9,8,4.65,8.1], // South facade
  [7.35,4.65,7.9,8,6.5,8.1], // South facade
  [7.35,6.5,7.9,8,6.96,8.1], // South facade
  [0,3.6,-1.1,0.45,4.85,-0.9], // Classroom corridor wall
  [0,4.85,-1.1,0.45,5.95,-0.9], // Classroom corridor wall
  [0,5.95,-1.1,0.45,6.5,-0.9], // Classroom corridor wall
  [0,6.5,-1.1,0.45,6.96,-0.9], // Classroom corridor wall
  [0.45,5.95,-1.1,1.95,6.5,-0.9], // Classroom corridor wall
  [0.45,6.5,-1.1,1.95,6.96,-0.9], // Classroom corridor wall
  [1.95,3.6,-1.1,2.25,4.85,-0.9], // Classroom corridor wall
  [1.95,4.85,-1.1,2.25,5.95,-0.9], // Classroom corridor wall
  [1.95,5.95,-1.1,2.25,6.5,-0.9], // Classroom corridor wall
  [1.95,6.5,-1.1,2.25,6.96,-0.9], // Classroom corridor wall
  [2.25,3.6,-1.1,5.75,4.85,-0.9], // Classroom corridor wall
  [2.25,6.5,-1.1,5.75,6.96,-0.9], // Classroom corridor wall
  [5.75,3.6,-1.1,6.05,4.85,-0.9], // Classroom corridor wall
  [5.75,4.85,-1.1,6.05,5.95,-0.9], // Classroom corridor wall
  [5.75,5.95,-1.1,6.05,6.5,-0.9], // Classroom corridor wall
  [5.75,6.5,-1.1,6.05,6.96,-0.9], // Classroom corridor wall
  [6.05,5.95,-1.1,7.55,6.5,-0.9], // Classroom corridor wall
  [6.05,6.5,-1.1,7.55,6.96,-0.9], // Classroom corridor wall
  [7.55,3.6,-1.1,8,4.85,-0.9], // Classroom corridor wall
  [7.55,4.85,-1.1,8,5.95,-0.9], // Classroom corridor wall
  [7.55,5.95,-1.1,8,6.5,-0.9], // Classroom corridor wall
  [7.55,6.5,-1.1,8,6.96,-0.9], // Classroom corridor wall
  [7.9,3.6,-1,8.1,6.96,8], // Room partition
  [0,3.6,-4.1,0.6,4.7,-3.9], // Corridor courtyard facade
  [0,4.7,-4.1,0.6,6.5,-3.9], // Corridor courtyard facade
  [0,6.5,-4.1,0.6,6.96,-3.9], // Corridor courtyard facade
  [0.6,3.6,-4.1,7.4,4.7,-3.9], // Corridor courtyard facade
  [0.6,6.5,-4.1,7.4,6.96,-3.9], // Corridor courtyard facade
  [7.4,3.6,-4.1,8,4.7,-3.9], // Corridor courtyard facade
  [7.4,4.7,-4.1,8,6.5,-3.9], // Corridor courtyard facade
  [7.4,6.5,-4.1,8,6.96,-3.9], // Corridor courtyard facade
  [8,3.6,7.9,8.65,4.65,8.1], // South facade
  [8,4.65,7.9,8.65,6.5,8.1], // South facade
  [8,6.5,7.9,8.65,6.96,8.1], // South facade
  [8.65,3.6,7.9,15.35,4.65,8.1], // South facade
  [8.65,6.5,7.9,15.35,6.96,8.1], // South facade
  [15.35,3.6,7.9,16,4.65,8.1], // South facade
  [15.35,4.65,7.9,16,6.5,8.1], // South facade
  [15.35,6.5,7.9,16,6.96,8.1], // South facade
  [8,3.6,-1.1,8.45,4.85,-0.9], // Classroom corridor wall
  [8,4.85,-1.1,8.45,5.95,-0.9], // Classroom corridor wall
  [8,5.95,-1.1,8.45,6.5,-0.9], // Classroom corridor wall
  [8,6.5,-1.1,8.45,6.96,-0.9], // Classroom corridor wall
  [8.45,5.95,-1.1,9.95,6.5,-0.9], // Classroom corridor wall
  [8.45,6.5,-1.1,9.95,6.96,-0.9], // Classroom corridor wall
  [9.95,3.6,-1.1,10.25,4.85,-0.9], // Classroom corridor wall
  [9.95,4.85,-1.1,10.25,5.95,-0.9], // Classroom corridor wall
  [9.95,5.95,-1.1,10.25,6.5,-0.9], // Classroom corridor wall
  [9.95,6.5,-1.1,10.25,6.96,-0.9], // Classroom corridor wall
  [10.25,3.6,-1.1,13.75,4.85,-0.9], // Classroom corridor wall
  [10.25,6.5,-1.1,13.75,6.96,-0.9], // Classroom corridor wall
  [13.75,3.6,-1.1,14.05,4.85,-0.9], // Classroom corridor wall
  [13.75,4.85,-1.1,14.05,5.95,-0.9], // Classroom corridor wall
  [13.75,5.95,-1.1,14.05,6.5,-0.9], // Classroom corridor wall
  [13.75,6.5,-1.1,14.05,6.96,-0.9], // Classroom corridor wall
  [14.05,5.95,-1.1,15.55,6.5,-0.9], // Classroom corridor wall
  [14.05,6.5,-1.1,15.55,6.96,-0.9], // Classroom corridor wall
  [15.55,3.6,-1.1,16,4.85,-0.9], // Classroom corridor wall
  [15.55,4.85,-1.1,16,5.95,-0.9], // Classroom corridor wall
  [15.55,5.95,-1.1,16,6.5,-0.9], // Classroom corridor wall
  [15.55,6.5,-1.1,16,6.96,-0.9], // Classroom corridor wall
  [15.9,3.6,-1,16.1,6.96,8], // Room partition
  [8,3.6,-4.1,8.6,4.7,-3.9], // Corridor courtyard facade
  [8,4.7,-4.1,8.6,6.5,-3.9], // Corridor courtyard facade
  [8,6.5,-4.1,8.6,6.96,-3.9], // Corridor courtyard facade
  [8.6,3.6,-4.1,15.4,4.7,-3.9], // Corridor courtyard facade
  [8.6,6.5,-4.1,15.4,6.96,-3.9], // Corridor courtyard facade
  [15.4,3.6,-4.1,16,4.7,-3.9], // Corridor courtyard facade
  [15.4,4.7,-4.1,16,6.5,-3.9], // Corridor courtyard facade
  [15.4,6.5,-4.1,16,6.96,-3.9], // Corridor courtyard facade
  [16,3.6,7.9,16.65,4.65,8.1], // South facade
  [16,4.65,7.9,16.65,6.5,8.1], // South facade
  [16,6.5,7.9,16.65,6.96,8.1], // South facade
  [16.65,3.6,7.9,23.35,4.65,8.1], // South facade
  [16.65,6.5,7.9,23.35,6.96,8.1], // South facade
  [23.35,3.6,7.9,24,4.65,8.1], // South facade
  [23.35,4.65,7.9,24,6.5,8.1], // South facade
  [23.35,6.5,7.9,24,6.96,8.1], // South facade
  [16,3.6,-1.1,16.45,4.85,-0.9], // Classroom corridor wall
  [16,4.85,-1.1,16.45,5.95,-0.9], // Classroom corridor wall
  [16,5.95,-1.1,16.45,6.5,-0.9], // Classroom corridor wall
  [16,6.5,-1.1,16.45,6.96,-0.9], // Classroom corridor wall
  [16.45,5.95,-1.1,17.95,6.5,-0.9], // Classroom corridor wall
  [16.45,6.5,-1.1,17.95,6.96,-0.9], // Classroom corridor wall
  [17.95,3.6,-1.1,18.25,4.85,-0.9], // Classroom corridor wall
  [17.95,4.85,-1.1,18.25,5.95,-0.9], // Classroom corridor wall
  [17.95,5.95,-1.1,18.25,6.5,-0.9], // Classroom corridor wall
  [17.95,6.5,-1.1,18.25,6.96,-0.9], // Classroom corridor wall
  [18.25,3.6,-1.1,21.75,4.85,-0.9], // Classroom corridor wall
  [18.25,6.5,-1.1,21.75,6.96,-0.9], // Classroom corridor wall
  [21.75,3.6,-1.1,22.05,4.85,-0.9], // Classroom corridor wall
  [21.75,4.85,-1.1,22.05,5.95,-0.9], // Classroom corridor wall
  [21.75,5.95,-1.1,22.05,6.5,-0.9], // Classroom corridor wall
  [21.75,6.5,-1.1,22.05,6.96,-0.9], // Classroom corridor wall
  [22.05,5.95,-1.1,23.55,6.5,-0.9], // Classroom corridor wall
  [22.05,6.5,-1.1,23.55,6.96,-0.9], // Classroom corridor wall
  [23.55,3.6,-1.1,24,4.85,-0.9], // Classroom corridor wall
  [23.55,4.85,-1.1,24,5.95,-0.9], // Classroom corridor wall
  [23.55,5.95,-1.1,24,6.5,-0.9], // Classroom corridor wall
  [23.55,6.5,-1.1,24,6.96,-0.9], // Classroom corridor wall
  [23.9,3.6,-1,24.1,6.96,8], // Room partition
  [16,3.6,-4.1,16.6,4.7,-3.9], // Corridor courtyard facade
  [16,4.7,-4.1,16.6,6.5,-3.9], // Corridor courtyard facade
  [16,6.5,-4.1,16.6,6.96,-3.9], // Corridor courtyard facade
  [16.6,3.6,-4.1,23.4,4.7,-3.9], // Corridor courtyard facade
  [16.6,6.5,-4.1,23.4,6.96,-3.9], // Corridor courtyard facade
  [23.4,3.6,-4.1,24,4.7,-3.9], // Corridor courtyard facade
  [23.4,4.7,-4.1,24,6.5,-3.9], // Corridor courtyard facade
  [23.4,6.5,-4.1,24,6.96,-3.9], // Corridor courtyard facade
  [15.65,3.745,-3.9,16.35,4.895,-3.6], // Fire cabinet
  [-24,7.2,7.9,-23.35,8.25,8.1], // South facade
  [-24,8.25,7.9,-23.35,10.1,8.1], // South facade
  [-24,10.1,7.9,-23.35,10.56,8.1], // South facade
  [-23.35,7.2,7.9,-16.65,8.25,8.1], // South facade
  [-23.35,10.1,7.9,-16.65,10.56,8.1], // South facade
  [-16.65,7.2,7.9,-16,8.25,8.1], // South facade
  [-16.65,8.25,7.9,-16,10.1,8.1], // South facade
  [-16.65,10.1,7.9,-16,10.56,8.1], // South facade
  [-24,7.2,-1.1,-23.55,8.45,-0.9], // Classroom corridor wall
  [-24,8.45,-1.1,-23.55,9.55,-0.9], // Classroom corridor wall
  [-24,9.55,-1.1,-23.55,10.1,-0.9], // Classroom corridor wall
  [-24,10.1,-1.1,-23.55,10.56,-0.9], // Classroom corridor wall
  [-23.55,9.55,-1.1,-22.05,10.1,-0.9], // Classroom corridor wall
  [-23.55,10.1,-1.1,-22.05,10.56,-0.9], // Classroom corridor wall
  [-22.05,7.2,-1.1,-21.75,8.45,-0.9], // Classroom corridor wall
  [-22.05,8.45,-1.1,-21.75,9.55,-0.9], // Classroom corridor wall
  [-22.05,9.55,-1.1,-21.75,10.1,-0.9], // Classroom corridor wall
  [-22.05,10.1,-1.1,-21.75,10.56,-0.9], // Classroom corridor wall
  [-21.75,7.2,-1.1,-18.25,8.45,-0.9], // Classroom corridor wall
  [-21.75,10.1,-1.1,-18.25,10.56,-0.9], // Classroom corridor wall
  [-18.25,7.2,-1.1,-17.95,8.45,-0.9], // Classroom corridor wall
  [-18.25,8.45,-1.1,-17.95,9.55,-0.9], // Classroom corridor wall
  [-18.25,9.55,-1.1,-17.95,10.1,-0.9], // Classroom corridor wall
  [-18.25,10.1,-1.1,-17.95,10.56,-0.9], // Classroom corridor wall
  [-17.95,9.55,-1.1,-16.45,10.1,-0.9], // Classroom corridor wall
  [-17.95,10.1,-1.1,-16.45,10.56,-0.9], // Classroom corridor wall
  [-16.45,7.2,-1.1,-16,8.45,-0.9], // Classroom corridor wall
  [-16.45,8.45,-1.1,-16,9.55,-0.9], // Classroom corridor wall
  [-16.45,9.55,-1.1,-16,10.1,-0.9], // Classroom corridor wall
  [-16.45,10.1,-1.1,-16,10.56,-0.9], // Classroom corridor wall
  [-24.1,7.2,-1,-23.9,10.56,8], // West room end
  [-16.1,7.2,-1,-15.9,10.56,8], // Room partition
  [-24,7.2,-4.1,-21,10.56,-3.9], // Corridor courtyard facade
  [-18,7.2,-4.1,-16,10.56,-3.9], // Corridor courtyard facade
  [-16,7.2,7.9,-15.35,8.25,8.1], // South facade
  [-16,8.25,7.9,-15.35,10.1,8.1], // South facade
  [-16,10.1,7.9,-15.35,10.56,8.1], // South facade
  [-15.35,7.2,7.9,-8.65,8.25,8.1], // South facade
  [-15.35,10.1,7.9,-8.65,10.56,8.1], // South facade
  [-8.65,7.2,7.9,-8,8.25,8.1], // South facade
  [-8.65,8.25,7.9,-8,10.1,8.1], // South facade
  [-8.65,10.1,7.9,-8,10.56,8.1], // South facade
  [-16,7.2,-1.1,-15.55,8.45,-0.9], // Classroom corridor wall
  [-16,8.45,-1.1,-15.55,9.55,-0.9], // Classroom corridor wall
  [-16,9.55,-1.1,-15.55,10.1,-0.9], // Classroom corridor wall
  [-16,10.1,-1.1,-15.55,10.56,-0.9], // Classroom corridor wall
  [-15.55,9.55,-1.1,-14.05,10.1,-0.9], // Classroom corridor wall
  [-15.55,10.1,-1.1,-14.05,10.56,-0.9], // Classroom corridor wall
  [-14.05,7.2,-1.1,-13.75,8.45,-0.9], // Classroom corridor wall
  [-14.05,8.45,-1.1,-13.75,9.55,-0.9], // Classroom corridor wall
  [-14.05,9.55,-1.1,-13.75,10.1,-0.9], // Classroom corridor wall
  [-14.05,10.1,-1.1,-13.75,10.56,-0.9], // Classroom corridor wall
  [-13.75,7.2,-1.1,-10.25,8.45,-0.9], // Classroom corridor wall
  [-13.75,10.1,-1.1,-10.25,10.56,-0.9], // Classroom corridor wall
  [-10.25,7.2,-1.1,-9.95,8.45,-0.9], // Classroom corridor wall
  [-10.25,8.45,-1.1,-9.95,9.55,-0.9], // Classroom corridor wall
  [-10.25,9.55,-1.1,-9.95,10.1,-0.9], // Classroom corridor wall
  [-10.25,10.1,-1.1,-9.95,10.56,-0.9], // Classroom corridor wall
  [-9.95,9.55,-1.1,-8.45,10.1,-0.9], // Classroom corridor wall
  [-9.95,10.1,-1.1,-8.45,10.56,-0.9], // Classroom corridor wall
  [-8.45,7.2,-1.1,-8,8.45,-0.9], // Classroom corridor wall
  [-8.45,8.45,-1.1,-8,9.55,-0.9], // Classroom corridor wall
  [-8.45,9.55,-1.1,-8,10.1,-0.9], // Classroom corridor wall
  [-8.45,10.1,-1.1,-8,10.56,-0.9], // Classroom corridor wall
  [-8.1,7.2,-1,-7.9,10.56,8], // Room partition
  [-16,7.2,-4.1,-15.4,8.3,-3.9], // Corridor courtyard facade
  [-16,8.3,-4.1,-15.4,10.1,-3.9], // Corridor courtyard facade
  [-16,10.1,-4.1,-15.4,10.56,-3.9], // Corridor courtyard facade
  [-15.4,7.2,-4.1,-8.6,8.3,-3.9], // Corridor courtyard facade
  [-15.4,10.1,-4.1,-8.6,10.56,-3.9], // Corridor courtyard facade
  [-8.6,7.2,-4.1,-8,8.3,-3.9], // Corridor courtyard facade
  [-8.6,8.3,-4.1,-8,10.1,-3.9], // Corridor courtyard facade
  [-8.6,10.1,-4.1,-8,10.56,-3.9], // Corridor courtyard facade
  [-8,7.2,7.9,-7.35,8.25,8.1], // South facade
  [-8,8.25,7.9,-7.35,10.1,8.1], // South facade
  [-8,10.1,7.9,-7.35,10.56,8.1], // South facade
  [-7.35,7.2,7.9,-0.65,8.25,8.1], // South facade
  [-7.35,10.1,7.9,-0.65,10.56,8.1], // South facade
  [-0.65,7.2,7.9,0,8.25,8.1], // South facade
  [-0.65,8.25,7.9,0,10.1,8.1], // South facade
  [-0.65,10.1,7.9,0,10.56,8.1], // South facade
  [-8,7.2,-1.1,-7.55,8.45,-0.9], // Classroom corridor wall
  [-8,8.45,-1.1,-7.55,9.55,-0.9], // Classroom corridor wall
  [-8,9.55,-1.1,-7.55,10.1,-0.9], // Classroom corridor wall
  [-8,10.1,-1.1,-7.55,10.56,-0.9], // Classroom corridor wall
  [-7.55,9.55,-1.1,-6.05,10.1,-0.9], // Classroom corridor wall
  [-7.55,10.1,-1.1,-6.05,10.56,-0.9], // Classroom corridor wall
  [-6.05,7.2,-1.1,-5.75,8.45,-0.9], // Classroom corridor wall
  [-6.05,8.45,-1.1,-5.75,9.55,-0.9], // Classroom corridor wall
  [-6.05,9.55,-1.1,-5.75,10.1,-0.9], // Classroom corridor wall
  [-6.05,10.1,-1.1,-5.75,10.56,-0.9], // Classroom corridor wall
  [-5.75,7.2,-1.1,-2.25,8.45,-0.9], // Classroom corridor wall
  [-5.75,10.1,-1.1,-2.25,10.56,-0.9], // Classroom corridor wall
  [-2.25,7.2,-1.1,-1.95,8.45,-0.9], // Classroom corridor wall
  [-2.25,8.45,-1.1,-1.95,9.55,-0.9], // Classroom corridor wall
  [-2.25,9.55,-1.1,-1.95,10.1,-0.9], // Classroom corridor wall
  [-2.25,10.1,-1.1,-1.95,10.56,-0.9], // Classroom corridor wall
  [-1.95,9.55,-1.1,-0.45,10.1,-0.9], // Classroom corridor wall
  [-1.95,10.1,-1.1,-0.45,10.56,-0.9], // Classroom corridor wall
  [-0.45,7.2,-1.1,0,8.45,-0.9], // Classroom corridor wall
  [-0.45,8.45,-1.1,0,9.55,-0.9], // Classroom corridor wall
  [-0.45,9.55,-1.1,0,10.1,-0.9], // Classroom corridor wall
  [-0.45,10.1,-1.1,0,10.56,-0.9], // Classroom corridor wall
  [-0.1,7.2,-1,0.1,10.56,8], // Room partition
  [-8,7.2,-4.1,-7.4,8.3,-3.9], // Corridor courtyard facade
  [-8,8.3,-4.1,-7.4,10.1,-3.9], // Corridor courtyard facade
  [-8,10.1,-4.1,-7.4,10.56,-3.9], // Corridor courtyard facade
  [-7.4,7.2,-4.1,-0.6,8.3,-3.9], // Corridor courtyard facade
  [-7.4,10.1,-4.1,-0.6,10.56,-3.9], // Corridor courtyard facade
  [-0.6,7.2,-4.1,0,8.3,-3.9], // Corridor courtyard facade
  [-0.6,8.3,-4.1,0,10.1,-3.9], // Corridor courtyard facade
  [-0.6,10.1,-4.1,0,10.56,-3.9], // Corridor courtyard facade
  [0,7.2,7.9,0.65,8.25,8.1], // South facade
  [0,8.25,7.9,0.65,10.1,8.1], // South facade
  [0,10.1,7.9,0.65,10.56,8.1], // South facade
  [0.65,7.2,7.9,7.35,8.25,8.1], // South facade
  [0.65,10.1,7.9,7.35,10.56,8.1], // South facade
  [7.35,7.2,7.9,8,8.25,8.1], // South facade
  [7.35,8.25,7.9,8,10.1,8.1], // South facade
  [7.35,10.1,7.9,8,10.56,8.1], // South facade
  [0,7.2,-1.1,0.45,8.45,-0.9], // Classroom corridor wall
  [0,8.45,-1.1,0.45,9.55,-0.9], // Classroom corridor wall
  [0,9.55,-1.1,0.45,10.1,-0.9], // Classroom corridor wall
  [0,10.1,-1.1,0.45,10.56,-0.9], // Classroom corridor wall
  [0.45,9.55,-1.1,1.95,10.1,-0.9], // Classroom corridor wall
  [0.45,10.1,-1.1,1.95,10.56,-0.9], // Classroom corridor wall
  [1.95,7.2,-1.1,2.25,8.45,-0.9], // Classroom corridor wall
  [1.95,8.45,-1.1,2.25,9.55,-0.9], // Classroom corridor wall
  [1.95,9.55,-1.1,2.25,10.1,-0.9], // Classroom corridor wall
  [1.95,10.1,-1.1,2.25,10.56,-0.9], // Classroom corridor wall
  [2.25,7.2,-1.1,5.75,8.45,-0.9], // Classroom corridor wall
  [2.25,10.1,-1.1,5.75,10.56,-0.9], // Classroom corridor wall
  [5.75,7.2,-1.1,6.05,8.45,-0.9], // Classroom corridor wall
  [5.75,8.45,-1.1,6.05,9.55,-0.9], // Classroom corridor wall
  [5.75,9.55,-1.1,6.05,10.1,-0.9], // Classroom corridor wall
  [5.75,10.1,-1.1,6.05,10.56,-0.9], // Classroom corridor wall
  [6.05,9.55,-1.1,7.55,10.1,-0.9], // Classroom corridor wall
  [6.05,10.1,-1.1,7.55,10.56,-0.9], // Classroom corridor wall
  [7.55,7.2,-1.1,8,8.45,-0.9], // Classroom corridor wall
  [7.55,8.45,-1.1,8,9.55,-0.9], // Classroom corridor wall
  [7.55,9.55,-1.1,8,10.1,-0.9], // Classroom corridor wall
  [7.55,10.1,-1.1,8,10.56,-0.9], // Classroom corridor wall
  [7.9,7.2,-1,8.1,10.56,8], // Room partition
  [0,7.2,-4.1,0.6,8.3,-3.9], // Corridor courtyard facade
  [0,8.3,-4.1,0.6,10.1,-3.9], // Corridor courtyard facade
  [0,10.1,-4.1,0.6,10.56,-3.9], // Corridor courtyard facade
  [0.6,7.2,-4.1,7.4,8.3,-3.9], // Corridor courtyard facade
  [0.6,10.1,-4.1,7.4,10.56,-3.9], // Corridor courtyard facade
  [7.4,7.2,-4.1,8,8.3,-3.9], // Corridor courtyard facade
  [7.4,8.3,-4.1,8,10.1,-3.9], // Corridor courtyard facade
  [7.4,10.1,-4.1,8,10.56,-3.9], // Corridor courtyard facade
  [8,7.2,7.9,8.65,8.25,8.1], // South facade
  [8,8.25,7.9,8.65,10.1,8.1], // South facade
  [8,10.1,7.9,8.65,10.56,8.1], // South facade
  [8.65,7.2,7.9,15.35,8.25,8.1], // South facade
  [8.65,10.1,7.9,15.35,10.56,8.1], // South facade
  [15.35,7.2,7.9,16,8.25,8.1], // South facade
  [15.35,8.25,7.9,16,10.1,8.1], // South facade
  [15.35,10.1,7.9,16,10.56,8.1], // South facade
  [8,7.2,-1.1,8.45,8.45,-0.9], // Classroom corridor wall
  [8,8.45,-1.1,8.45,9.55,-0.9], // Classroom corridor wall
  [8,9.55,-1.1,8.45,10.1,-0.9], // Classroom corridor wall
  [8,10.1,-1.1,8.45,10.56,-0.9], // Classroom corridor wall
  [8.45,9.55,-1.1,9.95,10.1,-0.9], // Classroom corridor wall
  [8.45,10.1,-1.1,9.95,10.56,-0.9], // Classroom corridor wall
  [9.95,7.2,-1.1,10.25,8.45,-0.9], // Classroom corridor wall
  [9.95,8.45,-1.1,10.25,9.55,-0.9], // Classroom corridor wall
  [9.95,9.55,-1.1,10.25,10.1,-0.9], // Classroom corridor wall
  [9.95,10.1,-1.1,10.25,10.56,-0.9], // Classroom corridor wall
  [10.25,7.2,-1.1,13.75,8.45,-0.9], // Classroom corridor wall
  [10.25,10.1,-1.1,13.75,10.56,-0.9], // Classroom corridor wall
  [13.75,7.2,-1.1,14.05,8.45,-0.9], // Classroom corridor wall
  [13.75,8.45,-1.1,14.05,9.55,-0.9], // Classroom corridor wall
  [13.75,9.55,-1.1,14.05,10.1,-0.9], // Classroom corridor wall
  [13.75,10.1,-1.1,14.05,10.56,-0.9], // Classroom corridor wall
  [14.05,9.55,-1.1,15.55,10.1,-0.9], // Classroom corridor wall
  [14.05,10.1,-1.1,15.55,10.56,-0.9], // Classroom corridor wall
  [15.55,7.2,-1.1,16,8.45,-0.9], // Classroom corridor wall
  [15.55,8.45,-1.1,16,9.55,-0.9], // Classroom corridor wall
  [15.55,9.55,-1.1,16,10.1,-0.9], // Classroom corridor wall
  [15.55,10.1,-1.1,16,10.56,-0.9], // Classroom corridor wall
  [15.9,7.2,-1,16.1,10.56,8], // Room partition
  [8,7.2,-4.1,8.6,8.3,-3.9], // Corridor courtyard facade
  [8,8.3,-4.1,8.6,10.1,-3.9], // Corridor courtyard facade
  [8,10.1,-4.1,8.6,10.56,-3.9], // Corridor courtyard facade
  [8.6,7.2,-4.1,15.4,8.3,-3.9], // Corridor courtyard facade
  [8.6,10.1,-4.1,15.4,10.56,-3.9], // Corridor courtyard facade
  [15.4,7.2,-4.1,16,8.3,-3.9], // Corridor courtyard facade
  [15.4,8.3,-4.1,16,10.1,-3.9], // Corridor courtyard facade
  [15.4,10.1,-4.1,16,10.56,-3.9], // Corridor courtyard facade
  [16,7.2,7.9,16.65,8.25,8.1], // South facade
  [16,8.25,7.9,16.65,10.1,8.1], // South facade
  [16,10.1,7.9,16.65,10.56,8.1], // South facade
  [16.65,7.2,7.9,23.35,8.25,8.1], // South facade
  [16.65,10.1,7.9,23.35,10.56,8.1], // South facade
  [23.35,7.2,7.9,24,8.25,8.1], // South facade
  [23.35,8.25,7.9,24,10.1,8.1], // South facade
  [23.35,10.1,7.9,24,10.56,8.1], // South facade
  [16,7.2,-1.1,16.45,8.45,-0.9], // Classroom corridor wall
  [16,8.45,-1.1,16.45,9.55,-0.9], // Classroom corridor wall
  [16,9.55,-1.1,16.45,10.1,-0.9], // Classroom corridor wall
  [16,10.1,-1.1,16.45,10.56,-0.9], // Classroom corridor wall
  [16.45,9.55,-1.1,17.95,10.1,-0.9], // Classroom corridor wall
  [16.45,10.1,-1.1,17.95,10.56,-0.9], // Classroom corridor wall
  [17.95,7.2,-1.1,18.25,8.45,-0.9], // Classroom corridor wall
  [17.95,8.45,-1.1,18.25,9.55,-0.9], // Classroom corridor wall
  [17.95,9.55,-1.1,18.25,10.1,-0.9], // Classroom corridor wall
  [17.95,10.1,-1.1,18.25,10.56,-0.9], // Classroom corridor wall
  [18.25,7.2,-1.1,21.75,8.45,-0.9], // Classroom corridor wall
  [18.25,10.1,-1.1,21.75,10.56,-0.9], // Classroom corridor wall
  [21.75,7.2,-1.1,22.05,8.45,-0.9], // Classroom corridor wall
  [21.75,8.45,-1.1,22.05,9.55,-0.9], // Classroom corridor wall
  [21.75,9.55,-1.1,22.05,10.1,-0.9], // Classroom corridor wall
  [21.75,10.1,-1.1,22.05,10.56,-0.9], // Classroom corridor wall
  [22.05,9.55,-1.1,23.55,10.1,-0.9], // Classroom corridor wall
  [22.05,10.1,-1.1,23.55,10.56,-0.9], // Classroom corridor wall
  [23.55,7.2,-1.1,24,8.45,-0.9], // Classroom corridor wall
  [23.55,8.45,-1.1,24,9.55,-0.9], // Classroom corridor wall
  [23.55,9.55,-1.1,24,10.1,-0.9], // Classroom corridor wall
  [23.55,10.1,-1.1,24,10.56,-0.9], // Classroom corridor wall
  [23.9,7.2,-1,24.1,10.56,8], // Room partition
  [16,7.2,-4.1,16.6,8.3,-3.9], // Corridor courtyard facade
  [16,8.3,-4.1,16.6,10.1,-3.9], // Corridor courtyard facade
  [16,10.1,-4.1,16.6,10.56,-3.9], // Corridor courtyard facade
  [16.6,7.2,-4.1,23.4,8.3,-3.9], // Corridor courtyard facade
  [16.6,10.1,-4.1,23.4,10.56,-3.9], // Corridor courtyard facade
  [23.4,7.2,-4.1,24,8.3,-3.9], // Corridor courtyard facade
  [23.4,8.3,-4.1,24,10.1,-3.9], // Corridor courtyard facade
  [23.4,10.1,-4.1,24,10.56,-3.9], // Corridor courtyard facade
  [15.65,7.345,-3.9,16.35,8.495,-3.6], // Fire cabinet
  [-30,0,-4.1,-24,3.36,-3.9], // Wing start wall
  [-30.1,0,-4.5,-29.9,1.05,-4], // Wing west facade
  [-30.1,1.05,-4.5,-29.9,2.9,-4], // Wing west facade
  [-30.1,2.9,-4.5,-29.9,3.36,-4], // Wing west facade
  [-30.1,0,-11.5,-29.9,1.05,-4.5], // Wing west facade
  [-30.1,2.9,-11.5,-29.9,3.36,-4.5], // Wing west facade
  [-30.1,0,-12,-29.9,1.05,-11.5], // Wing west facade
  [-30.1,1.05,-12,-29.9,2.9,-11.5], // Wing west facade
  [-30.1,2.9,-12,-29.9,3.36,-11.5], // Wing west facade
  [-21.1,0,-4.45,-20.9,1.25,-4], // Wing room corridor wall
  [-21.1,1.25,-4.45,-20.9,2.35,-4], // Wing room corridor wall
  [-21.1,2.35,-4.45,-20.9,2.9,-4], // Wing room corridor wall
  [-21.1,2.9,-4.45,-20.9,3.36,-4], // Wing room corridor wall
  [-21.1,2.35,-5.75,-20.9,2.9,-4.45], // Wing room corridor wall
  [-21.1,2.9,-5.75,-20.9,3.36,-4.45], // Wing room corridor wall
  [-21.1,0,-6.4,-20.9,1.25,-5.75], // Wing room corridor wall
  [-21.1,1.25,-6.4,-20.9,2.35,-5.75], // Wing room corridor wall
  [-21.1,2.35,-6.4,-20.9,2.9,-5.75], // Wing room corridor wall
  [-21.1,2.9,-6.4,-20.9,3.36,-5.75], // Wing room corridor wall
  [-21.1,0,-11.45,-20.9,1.25,-6.4], // Wing room corridor wall
  [-21.1,2.9,-11.45,-20.9,3.36,-6.4], // Wing room corridor wall
  [-21.1,0,-12,-20.9,1.25,-11.45], // Wing room corridor wall
  [-21.1,1.25,-12,-20.9,2.35,-11.45], // Wing room corridor wall
  [-21.1,2.35,-12,-20.9,2.9,-11.45], // Wing room corridor wall
  [-21.1,2.9,-12,-20.9,3.36,-11.45], // Wing room corridor wall
  [-30,0,-12.1,-21,3.36,-11.9], // Wing cross partition
  [-18.1,0,-4.6,-17.9,1.1,-4], // Wing courtyard facade
  [-18.1,1.1,-4.6,-17.9,2.9,-4], // Wing courtyard facade
  [-18.1,2.9,-4.6,-17.9,3.36,-4], // Wing courtyard facade
  [-18.1,0,-11.4,-17.9,1.1,-4.6], // Wing courtyard facade
  [-18.1,2.9,-11.4,-17.9,3.36,-4.6], // Wing courtyard facade
  [-18.1,0,-12,-17.9,1.1,-11.4], // Wing courtyard facade
  [-18.1,1.1,-12,-17.9,2.9,-11.4], // Wing courtyard facade
  [-18.1,2.9,-12,-17.9,3.36,-11.4], // Wing courtyard facade
  [-30.1,0,-12.5,-29.9,1.05,-12], // Wing west facade
  [-30.1,1.05,-12.5,-29.9,2.9,-12], // Wing west facade
  [-30.1,2.9,-12.5,-29.9,3.36,-12], // Wing west facade
  [-30.1,0,-19.5,-29.9,1.05,-12.5], // Wing west facade
  [-30.1,2.9,-19.5,-29.9,3.36,-12.5], // Wing west facade
  [-30.1,0,-20,-29.9,1.05,-19.5], // Wing west facade
  [-30.1,1.05,-20,-29.9,2.9,-19.5], // Wing west facade
  [-30.1,2.9,-20,-29.9,3.36,-19.5], // Wing west facade
  [-21.1,0,-12.45,-20.9,1.25,-12], // Wing room corridor wall
  [-21.1,1.25,-12.45,-20.9,2.35,-12], // Wing room corridor wall
  [-21.1,2.35,-12.45,-20.9,2.9,-12], // Wing room corridor wall
  [-21.1,2.9,-12.45,-20.9,3.36,-12], // Wing room corridor wall
  [-21.1,2.35,-13.75,-20.9,2.9,-12.45], // Wing room corridor wall
  [-21.1,2.9,-13.75,-20.9,3.36,-12.45], // Wing room corridor wall
  [-21.1,0,-14.4,-20.9,1.25,-13.75], // Wing room corridor wall
  [-21.1,1.25,-14.4,-20.9,2.35,-13.75], // Wing room corridor wall
  [-21.1,2.35,-14.4,-20.9,2.9,-13.75], // Wing room corridor wall
  [-21.1,2.9,-14.4,-20.9,3.36,-13.75], // Wing room corridor wall
  [-21.1,0,-19.45,-20.9,1.25,-14.4], // Wing room corridor wall
  [-21.1,2.9,-19.45,-20.9,3.36,-14.4], // Wing room corridor wall
  [-21.1,0,-20,-20.9,1.25,-19.45], // Wing room corridor wall
  [-21.1,1.25,-20,-20.9,2.35,-19.45], // Wing room corridor wall
  [-21.1,2.35,-20,-20.9,2.9,-19.45], // Wing room corridor wall
  [-21.1,2.9,-20,-20.9,3.36,-19.45], // Wing room corridor wall
  [-30,0,-20.1,-21,3.36,-19.9], // Wing cross partition
  [-18.1,0,-12.6,-17.9,1.1,-12], // Wing courtyard facade
  [-18.1,1.1,-12.6,-17.9,2.9,-12], // Wing courtyard facade
  [-18.1,2.9,-12.6,-17.9,3.36,-12], // Wing courtyard facade
  [-18.1,0,-19.4,-17.9,1.1,-12.6], // Wing courtyard facade
  [-18.1,2.9,-19.4,-17.9,3.36,-12.6], // Wing courtyard facade
  [-18.1,0,-20,-17.9,1.1,-19.4], // Wing courtyard facade
  [-18.1,1.1,-20,-17.9,2.9,-19.4], // Wing courtyard facade
  [-18.1,2.9,-20,-17.9,3.36,-19.4], // Wing courtyard facade
  [-30.1,0,-20.5,-29.9,1.3,-20], // Wing west facade
  [-30.1,1.3,-20.5,-29.9,2.9,-20], // Wing west facade
  [-30.1,2.9,-20.5,-29.9,3.36,-20], // Wing west facade
  [-30.1,0,-23.5,-29.9,1.3,-20.5], // Wing west facade
  [-30.1,2.9,-23.5,-29.9,3.36,-20.5], // Wing west facade
  [-30.1,0,-24,-29.9,1.3,-23.5], // Wing west facade
  [-30.1,1.3,-24,-29.9,2.9,-23.5], // Wing west facade
  [-30.1,2.9,-24,-29.9,3.36,-23.5], // Wing west facade
  [-21.1,0,-20.45,-20.9,2.35,-20], // Wing room corridor wall
  [-21.1,2.35,-20.45,-20.9,3.36,-20], // Wing room corridor wall
  [-21.1,2.35,-21.75,-20.9,3.36,-20.45], // Wing room corridor wall
  [-21.1,0,-24,-20.9,2.35,-21.75], // Wing room corridor wall
  [-21.1,2.35,-24,-20.9,3.36,-21.75], // Wing room corridor wall
  [-30,0,-24.1,-21,3.36,-23.9], // Wing cross partition
  [-29.75,0,-21.365,-26.75,2.1,-21.295], // Stall side
  [-26.78,0,-20.36,-26.72,2.05,-20.23], // Stall front
  [-26.78,2.05,-20.36,-26.72,2.1,-20.23], // Stall front
  [-26.78,2.05,-21.2,-26.72,2.1,-20.36], // Stall front
  [-26.78,0,-21.33,-26.72,2.05,-21.2], // Stall front
  [-26.78,2.05,-21.33,-26.72,2.1,-21.2], // Stall front
  [-29.435,0,-21.044,-28.64,0.944,-20.516000000000002], // Toilet pedestal
  [-29.75,0,-22.535,-26.75,2.1,-22.465], // Stall side
  [-26.78,0,-21.53,-26.72,2.05,-21.4], // Stall front
  [-26.78,2.05,-21.53,-26.72,2.1,-21.4], // Stall front
  [-26.78,2.05,-22.37,-26.72,2.1,-21.53], // Stall front
  [-26.78,0,-22.5,-26.72,2.05,-22.37], // Stall front
  [-26.78,2.05,-22.5,-26.72,2.1,-22.37], // Stall front
  [-29.435,0,-22.214000000000002,-28.64,0.944,-21.686000000000003], // Toilet pedestal
  [-29.75,0,-23.705,-26.75,2.1,-23.635], // Stall side
  [-26.78,0,-22.7,-26.72,2.05,-22.57], // Stall front
  [-26.78,2.05,-22.7,-26.72,2.1,-22.57], // Stall front
  [-26.78,2.05,-23.54,-26.72,2.1,-22.7], // Stall front
  [-26.78,0,-23.67,-26.72,2.05,-23.54], // Stall front
  [-26.78,2.05,-23.67,-26.72,2.1,-23.54], // Stall front
  [-29.435,0,-23.383999999999997,-28.64,0.944,-22.855999999999998], // Toilet pedestal
  [-25.785,0.68,-23.69,-25.055,0.92,-23.18], // Sculpted wash basin
  [-25.53,0.015,-23.635,-25.31,0.715,-23.395], // Basin pedestal
  [-24.145,0.68,-23.69,-23.415,0.92,-23.18], // Sculpted wash basin
  [-23.89,0.015,-23.635,-23.67,0.715,-23.395], // Basin pedestal
  [-30.1,0,-24.5,-29.9,1.3,-24], // Wing west facade
  [-30.1,1.3,-24.5,-29.9,2.9,-24], // Wing west facade
  [-30.1,2.9,-24.5,-29.9,3.36,-24], // Wing west facade
  [-30.1,0,-27.5,-29.9,1.3,-24.5], // Wing west facade
  [-30.1,2.9,-27.5,-29.9,3.36,-24.5], // Wing west facade
  [-30.1,0,-28,-29.9,1.3,-27.5], // Wing west facade
  [-30.1,1.3,-28,-29.9,2.9,-27.5], // Wing west facade
  [-30.1,2.9,-28,-29.9,3.36,-27.5], // Wing west facade
  [-21.1,0,-24.45,-20.9,2.35,-24], // Wing room corridor wall
  [-21.1,2.35,-24.45,-20.9,3.36,-24], // Wing room corridor wall
  [-21.1,2.35,-25.75,-20.9,3.36,-24.45], // Wing room corridor wall
  [-21.1,0,-28,-20.9,2.35,-25.75], // Wing room corridor wall
  [-21.1,2.35,-28,-20.9,3.36,-25.75], // Wing room corridor wall
  [-30,0,-28.1,-21,3.36,-27.9], // Wing cross partition
  [-29.75,0,-25.365,-26.75,2.1,-25.295], // Stall side
  [-26.78,0,-24.36,-26.72,2.05,-24.23], // Stall front
  [-26.78,2.05,-24.36,-26.72,2.1,-24.23], // Stall front
  [-26.78,2.05,-25.2,-26.72,2.1,-24.36], // Stall front
  [-26.78,0,-25.33,-26.72,2.05,-25.2], // Stall front
  [-26.78,2.05,-25.33,-26.72,2.1,-25.2], // Stall front
  [-29.435,0,-25.044,-28.64,0.944,-24.516000000000002], // Toilet pedestal
  [-29.75,0,-26.535,-26.75,2.1,-26.465], // Stall side
  [-26.78,0,-25.53,-26.72,2.05,-25.4], // Stall front
  [-26.78,2.05,-25.53,-26.72,2.1,-25.4], // Stall front
  [-26.78,2.05,-26.37,-26.72,2.1,-25.53], // Stall front
  [-26.78,0,-26.5,-26.72,2.05,-26.37], // Stall front
  [-26.78,2.05,-26.5,-26.72,2.1,-26.37], // Stall front
  [-29.435,0,-26.214000000000002,-28.64,0.944,-25.686000000000003], // Toilet pedestal
  [-29.75,0,-27.705,-26.75,2.1,-27.635], // Stall side
  [-26.78,0,-26.7,-26.72,2.05,-26.57], // Stall front
  [-26.78,2.05,-26.7,-26.72,2.1,-26.57], // Stall front
  [-26.78,2.05,-27.54,-26.72,2.1,-26.7], // Stall front
  [-26.78,0,-27.67,-26.72,2.05,-27.54], // Stall front
  [-26.78,2.05,-27.67,-26.72,2.1,-27.54], // Stall front
  [-29.435,0,-27.383999999999997,-28.64,0.944,-26.855999999999998], // Toilet pedestal
  [-25.785,0.68,-27.69,-25.055,0.92,-27.18], // Sculpted wash basin
  [-25.53,0.015,-27.635,-25.31,0.715,-27.395], // Basin pedestal
  [-24.145,0.68,-27.69,-23.415,0.92,-27.18], // Sculpted wash basin
  [-23.89,0.015,-27.635,-23.67,0.715,-27.395], // Basin pedestal
  [-18.1,0,-25,-17.9,2.9,-20], // Wing courtyard facade
  [-18.1,2.9,-25,-17.9,3.36,-20], // Wing courtyard facade
  [-18.1,2.9,-28,-17.9,3.36,-25], // Wing courtyard facade
  [-21,0,-28.1,-20.6,1.1,-27.9], // Wing north end
  [-21,1.1,-28.1,-20.6,2.9,-27.9], // Wing north end
  [-21,2.9,-28.1,-20.6,3.36,-27.9], // Wing north end
  [-20.6,0,-28.1,-18.6,1.1,-27.9], // Wing north end
  [-20.6,2.9,-28.1,-18.6,3.36,-27.9], // Wing north end
  [-18.6,0,-28.1,-18,1.1,-27.9], // Wing north end
  [-18.6,1.1,-28.1,-18,2.9,-27.9], // Wing north end
  [-18.6,2.9,-28.1,-18,3.36,-27.9], // Wing north end
  [-30,3.6,-4.1,-24,6.96,-3.9], // Wing start wall
  [-30.1,3.6,-4.5,-29.9,4.65,-4], // Wing west facade
  [-30.1,4.65,-4.5,-29.9,6.5,-4], // Wing west facade
  [-30.1,6.5,-4.5,-29.9,6.96,-4], // Wing west facade
  [-30.1,3.6,-11.5,-29.9,4.65,-4.5], // Wing west facade
  [-30.1,6.5,-11.5,-29.9,6.96,-4.5], // Wing west facade
  [-30.1,3.6,-12,-29.9,4.65,-11.5], // Wing west facade
  [-30.1,4.65,-12,-29.9,6.5,-11.5], // Wing west facade
  [-30.1,6.5,-12,-29.9,6.96,-11.5], // Wing west facade
  [-21.1,3.6,-4.45,-20.9,4.85,-4], // Wing room corridor wall
  [-21.1,4.85,-4.45,-20.9,5.95,-4], // Wing room corridor wall
  [-21.1,5.95,-4.45,-20.9,6.5,-4], // Wing room corridor wall
  [-21.1,6.5,-4.45,-20.9,6.96,-4], // Wing room corridor wall
  [-21.1,5.95,-5.75,-20.9,6.5,-4.45], // Wing room corridor wall
  [-21.1,6.5,-5.75,-20.9,6.96,-4.45], // Wing room corridor wall
  [-21.1,3.6,-6.4,-20.9,4.85,-5.75], // Wing room corridor wall
  [-21.1,4.85,-6.4,-20.9,5.95,-5.75], // Wing room corridor wall
  [-21.1,5.95,-6.4,-20.9,6.5,-5.75], // Wing room corridor wall
  [-21.1,6.5,-6.4,-20.9,6.96,-5.75], // Wing room corridor wall
  [-21.1,3.6,-11.45,-20.9,4.85,-6.4], // Wing room corridor wall
  [-21.1,6.5,-11.45,-20.9,6.96,-6.4], // Wing room corridor wall
  [-21.1,3.6,-12,-20.9,4.85,-11.45], // Wing room corridor wall
  [-21.1,4.85,-12,-20.9,5.95,-11.45], // Wing room corridor wall
  [-21.1,5.95,-12,-20.9,6.5,-11.45], // Wing room corridor wall
  [-21.1,6.5,-12,-20.9,6.96,-11.45], // Wing room corridor wall
  [-30,3.6,-12.1,-21,6.96,-11.9], // Wing cross partition
  [-18.1,3.6,-4.6,-17.9,4.7,-4], // Wing courtyard facade
  [-18.1,4.7,-4.6,-17.9,6.5,-4], // Wing courtyard facade
  [-18.1,6.5,-4.6,-17.9,6.96,-4], // Wing courtyard facade
  [-18.1,3.6,-11.4,-17.9,4.7,-4.6], // Wing courtyard facade
  [-18.1,6.5,-11.4,-17.9,6.96,-4.6], // Wing courtyard facade
  [-18.1,3.6,-12,-17.9,4.7,-11.4], // Wing courtyard facade
  [-18.1,4.7,-12,-17.9,6.5,-11.4], // Wing courtyard facade
  [-18.1,6.5,-12,-17.9,6.96,-11.4], // Wing courtyard facade
  [-30.1,3.6,-12.5,-29.9,4.65,-12], // Wing west facade
  [-30.1,4.65,-12.5,-29.9,6.5,-12], // Wing west facade
  [-30.1,6.5,-12.5,-29.9,6.96,-12], // Wing west facade
  [-30.1,3.6,-19.5,-29.9,4.65,-12.5], // Wing west facade
  [-30.1,6.5,-19.5,-29.9,6.96,-12.5], // Wing west facade
  [-30.1,3.6,-20,-29.9,4.65,-19.5], // Wing west facade
  [-30.1,4.65,-20,-29.9,6.5,-19.5], // Wing west facade
  [-30.1,6.5,-20,-29.9,6.96,-19.5], // Wing west facade
  [-21.1,3.6,-12.45,-20.9,4.85,-12], // Wing room corridor wall
  [-21.1,4.85,-12.45,-20.9,5.95,-12], // Wing room corridor wall
  [-21.1,5.95,-12.45,-20.9,6.5,-12], // Wing room corridor wall
  [-21.1,6.5,-12.45,-20.9,6.96,-12], // Wing room corridor wall
  [-21.1,5.95,-13.75,-20.9,6.5,-12.45], // Wing room corridor wall
  [-21.1,6.5,-13.75,-20.9,6.96,-12.45], // Wing room corridor wall
  [-21.1,3.6,-14.4,-20.9,4.85,-13.75], // Wing room corridor wall
  [-21.1,4.85,-14.4,-20.9,5.95,-13.75], // Wing room corridor wall
  [-21.1,5.95,-14.4,-20.9,6.5,-13.75], // Wing room corridor wall
  [-21.1,6.5,-14.4,-20.9,6.96,-13.75], // Wing room corridor wall
  [-21.1,3.6,-19.45,-20.9,4.85,-14.4], // Wing room corridor wall
  [-21.1,6.5,-19.45,-20.9,6.96,-14.4], // Wing room corridor wall
  [-21.1,3.6,-20,-20.9,4.85,-19.45], // Wing room corridor wall
  [-21.1,4.85,-20,-20.9,5.95,-19.45], // Wing room corridor wall
  [-21.1,5.95,-20,-20.9,6.5,-19.45], // Wing room corridor wall
  [-21.1,6.5,-20,-20.9,6.96,-19.45], // Wing room corridor wall
  [-30,3.6,-20.1,-21,6.96,-19.9], // Wing cross partition
  [-18.1,3.6,-12.6,-17.9,4.7,-12], // Wing courtyard facade
  [-18.1,4.7,-12.6,-17.9,6.5,-12], // Wing courtyard facade
  [-18.1,6.5,-12.6,-17.9,6.96,-12], // Wing courtyard facade
  [-18.1,3.6,-19.4,-17.9,4.7,-12.6], // Wing courtyard facade
  [-18.1,6.5,-19.4,-17.9,6.96,-12.6], // Wing courtyard facade
  [-18.1,3.6,-20,-17.9,4.7,-19.4], // Wing courtyard facade
  [-18.1,4.7,-20,-17.9,6.5,-19.4], // Wing courtyard facade
  [-18.1,6.5,-20,-17.9,6.96,-19.4], // Wing courtyard facade
  [-30.1,3.6,-20.5,-29.9,4.9,-20], // Wing west facade
  [-30.1,4.9,-20.5,-29.9,6.5,-20], // Wing west facade
  [-30.1,6.5,-20.5,-29.9,6.96,-20], // Wing west facade
  [-30.1,3.6,-23.5,-29.9,4.9,-20.5], // Wing west facade
  [-30.1,6.5,-23.5,-29.9,6.96,-20.5], // Wing west facade
  [-30.1,3.6,-24,-29.9,4.9,-23.5], // Wing west facade
  [-30.1,4.9,-24,-29.9,6.5,-23.5], // Wing west facade
  [-30.1,6.5,-24,-29.9,6.96,-23.5], // Wing west facade
  [-21.1,3.6,-20.45,-20.9,5.95,-20], // Wing room corridor wall
  [-21.1,5.95,-20.45,-20.9,6.96,-20], // Wing room corridor wall
  [-21.1,5.95,-21.75,-20.9,6.96,-20.45], // Wing room corridor wall
  [-21.1,3.6,-24,-20.9,5.95,-21.75], // Wing room corridor wall
  [-21.1,5.95,-24,-20.9,6.96,-21.75], // Wing room corridor wall
  [-30,3.6,-24.1,-21,6.96,-23.9], // Wing cross partition
  [-29.75,3.6,-21.365,-26.75,5.7,-21.295], // Stall side
  [-26.78,3.6,-20.36,-26.72,5.65,-20.23], // Stall front
  [-26.78,5.65,-20.36,-26.72,5.7,-20.23], // Stall front
  [-26.78,5.65,-21.2,-26.72,5.7,-20.36], // Stall front
  [-26.78,3.6,-21.33,-26.72,5.65,-21.2], // Stall front
  [-26.78,5.65,-21.33,-26.72,5.7,-21.2], // Stall front
  [-29.435,3.6,-21.044,-28.64,4.5440000000000005,-20.516000000000002], // Toilet pedestal
  [-29.75,3.6,-22.535,-26.75,5.7,-22.465], // Stall side
  [-26.78,3.6,-21.53,-26.72,5.65,-21.4], // Stall front
  [-26.78,5.65,-21.53,-26.72,5.7,-21.4], // Stall front
  [-26.78,5.65,-22.37,-26.72,5.7,-21.53], // Stall front
  [-26.78,3.6,-22.5,-26.72,5.65,-22.37], // Stall front
  [-26.78,5.65,-22.5,-26.72,5.7,-22.37], // Stall front
  [-29.435,3.6,-22.214000000000002,-28.64,4.5440000000000005,-21.686000000000003], // Toilet pedestal
  [-29.75,3.6,-23.705,-26.75,5.7,-23.635], // Stall side
  [-26.78,3.6,-22.7,-26.72,5.65,-22.57], // Stall front
  [-26.78,5.65,-22.7,-26.72,5.7,-22.57], // Stall front
  [-26.78,5.65,-23.54,-26.72,5.7,-22.7], // Stall front
  [-26.78,3.6,-23.67,-26.72,5.65,-23.54], // Stall front
  [-26.78,5.65,-23.67,-26.72,5.7,-23.54], // Stall front
  [-29.435,3.6,-23.383999999999997,-28.64,4.5440000000000005,-22.855999999999998], // Toilet pedestal
  [-25.785,4.28,-23.69,-25.055,4.52,-23.18], // Sculpted wash basin
  [-25.53,3.615,-23.635,-25.31,4.315,-23.395], // Basin pedestal
  [-24.145,4.28,-23.69,-23.415,4.52,-23.18], // Sculpted wash basin
  [-23.89,3.615,-23.635,-23.67,4.315,-23.395], // Basin pedestal
  [-30.1,3.6,-24.5,-29.9,4.9,-24], // Wing west facade
  [-30.1,4.9,-24.5,-29.9,6.5,-24], // Wing west facade
  [-30.1,6.5,-24.5,-29.9,6.96,-24], // Wing west facade
  [-30.1,3.6,-27.5,-29.9,4.9,-24.5], // Wing west facade
  [-30.1,6.5,-27.5,-29.9,6.96,-24.5], // Wing west facade
  [-30.1,3.6,-28,-29.9,4.9,-27.5], // Wing west facade
  [-30.1,4.9,-28,-29.9,6.5,-27.5], // Wing west facade
  [-30.1,6.5,-28,-29.9,6.96,-27.5], // Wing west facade
  [-21.1,3.6,-24.45,-20.9,5.95,-24], // Wing room corridor wall
  [-21.1,5.95,-24.45,-20.9,6.96,-24], // Wing room corridor wall
  [-21.1,5.95,-25.75,-20.9,6.96,-24.45], // Wing room corridor wall
  [-21.1,3.6,-28,-20.9,5.95,-25.75], // Wing room corridor wall
  [-21.1,5.95,-28,-20.9,6.96,-25.75], // Wing room corridor wall
  [-30,3.6,-28.1,-21,6.96,-27.9], // Wing cross partition
  [-29.75,3.6,-25.365,-26.75,5.7,-25.295], // Stall side
  [-26.78,3.6,-24.36,-26.72,5.65,-24.23], // Stall front
  [-26.78,5.65,-24.36,-26.72,5.7,-24.23], // Stall front
  [-26.78,5.65,-25.2,-26.72,5.7,-24.36], // Stall front
  [-26.78,3.6,-25.33,-26.72,5.65,-25.2], // Stall front
  [-26.78,5.65,-25.33,-26.72,5.7,-25.2], // Stall front
  [-29.435,3.6,-25.044,-28.64,4.5440000000000005,-24.516000000000002], // Toilet pedestal
  [-29.75,3.6,-26.535,-26.75,5.7,-26.465], // Stall side
  [-26.78,3.6,-25.53,-26.72,5.65,-25.4], // Stall front
  [-26.78,5.65,-25.53,-26.72,5.7,-25.4], // Stall front
  [-26.78,5.65,-26.37,-26.72,5.7,-25.53], // Stall front
  [-26.78,3.6,-26.5,-26.72,5.65,-26.37], // Stall front
  [-26.78,5.65,-26.5,-26.72,5.7,-26.37], // Stall front
  [-29.435,3.6,-26.214000000000002,-28.64,4.5440000000000005,-25.686000000000003], // Toilet pedestal
  [-29.75,3.6,-27.705,-26.75,5.7,-27.635], // Stall side
  [-26.78,3.6,-26.7,-26.72,5.65,-26.57], // Stall front
  [-26.78,5.65,-26.7,-26.72,5.7,-26.57], // Stall front
  [-26.78,5.65,-27.54,-26.72,5.7,-26.7], // Stall front
  [-26.78,3.6,-27.67,-26.72,5.65,-27.54], // Stall front
  [-26.78,5.65,-27.67,-26.72,5.7,-27.54], // Stall front
  [-29.435,3.6,-27.383999999999997,-28.64,4.5440000000000005,-26.855999999999998], // Toilet pedestal
  [-25.785,4.28,-27.69,-25.055,4.52,-27.18], // Sculpted wash basin
  [-25.53,3.615,-27.635,-25.31,4.315,-27.395], // Basin pedestal
  [-24.145,4.28,-27.69,-23.415,4.52,-27.18], // Sculpted wash basin
  [-23.89,3.615,-27.635,-23.67,4.315,-27.395], // Basin pedestal
  [-18.1,3.6,-20.6,-17.9,4.7,-20], // Wing courtyard facade
  [-18.1,4.7,-20.6,-17.9,6.5,-20], // Wing courtyard facade
  [-18.1,6.5,-20.6,-17.9,6.96,-20], // Wing courtyard facade
  [-18.1,3.6,-27.4,-17.9,4.7,-20.6], // Wing courtyard facade
  [-18.1,6.5,-27.4,-17.9,6.96,-20.6], // Wing courtyard facade
  [-18.1,3.6,-28,-17.9,4.7,-27.4], // Wing courtyard facade
  [-18.1,4.7,-28,-17.9,6.5,-27.4], // Wing courtyard facade
  [-18.1,6.5,-28,-17.9,6.96,-27.4], // Wing courtyard facade
  [-21,3.6,-28.1,-20.6,4.7,-27.9], // Wing north end
  [-21,4.7,-28.1,-20.6,6.5,-27.9], // Wing north end
  [-21,6.5,-28.1,-20.6,6.96,-27.9], // Wing north end
  [-20.6,3.6,-28.1,-18.6,4.7,-27.9], // Wing north end
  [-20.6,6.5,-28.1,-18.6,6.96,-27.9], // Wing north end
  [-18.6,3.6,-28.1,-18,4.7,-27.9], // Wing north end
  [-18.6,4.7,-28.1,-18,6.5,-27.9], // Wing north end
  [-18.6,6.5,-28.1,-18,6.96,-27.9], // Wing north end
  [-30,7.2,-4.1,-24,10.56,-3.9], // Wing start wall
  [-30.1,7.2,-4.5,-29.9,8.25,-4], // Wing west facade
  [-30.1,8.25,-4.5,-29.9,10.1,-4], // Wing west facade
  [-30.1,10.1,-4.5,-29.9,10.56,-4], // Wing west facade
  [-30.1,7.2,-11.5,-29.9,8.25,-4.5], // Wing west facade
  [-30.1,10.1,-11.5,-29.9,10.56,-4.5], // Wing west facade
  [-30.1,7.2,-12,-29.9,8.25,-11.5], // Wing west facade
  [-30.1,8.25,-12,-29.9,10.1,-11.5], // Wing west facade
  [-30.1,10.1,-12,-29.9,10.56,-11.5], // Wing west facade
  [-21.1,7.2,-4.45,-20.9,8.45,-4], // Wing room corridor wall
  [-21.1,8.45,-4.45,-20.9,9.55,-4], // Wing room corridor wall
  [-21.1,9.55,-4.45,-20.9,10.1,-4], // Wing room corridor wall
  [-21.1,10.1,-4.45,-20.9,10.56,-4], // Wing room corridor wall
  [-21.1,9.55,-5.75,-20.9,10.1,-4.45], // Wing room corridor wall
  [-21.1,10.1,-5.75,-20.9,10.56,-4.45], // Wing room corridor wall
  [-21.1,7.2,-6.4,-20.9,8.45,-5.75], // Wing room corridor wall
  [-21.1,8.45,-6.4,-20.9,9.55,-5.75], // Wing room corridor wall
  [-21.1,9.55,-6.4,-20.9,10.1,-5.75], // Wing room corridor wall
  [-21.1,10.1,-6.4,-20.9,10.56,-5.75], // Wing room corridor wall
  [-21.1,7.2,-11.45,-20.9,8.45,-6.4], // Wing room corridor wall
  [-21.1,10.1,-11.45,-20.9,10.56,-6.4], // Wing room corridor wall
  [-21.1,7.2,-12,-20.9,8.45,-11.45], // Wing room corridor wall
  [-21.1,8.45,-12,-20.9,9.55,-11.45], // Wing room corridor wall
  [-21.1,9.55,-12,-20.9,10.1,-11.45], // Wing room corridor wall
  [-21.1,10.1,-12,-20.9,10.56,-11.45], // Wing room corridor wall
  [-30,7.2,-12.1,-21,10.56,-11.9], // Wing cross partition
  [-18.1,7.2,-4.6,-17.9,8.3,-4], // Wing courtyard facade
  [-18.1,8.3,-4.6,-17.9,10.1,-4], // Wing courtyard facade
  [-18.1,10.1,-4.6,-17.9,10.56,-4], // Wing courtyard facade
  [-18.1,7.2,-11.4,-17.9,8.3,-4.6], // Wing courtyard facade
  [-18.1,10.1,-11.4,-17.9,10.56,-4.6], // Wing courtyard facade
  [-18.1,7.2,-12,-17.9,8.3,-11.4], // Wing courtyard facade
  [-18.1,8.3,-12,-17.9,10.1,-11.4], // Wing courtyard facade
  [-18.1,10.1,-12,-17.9,10.56,-11.4], // Wing courtyard facade
  [-30.1,7.2,-12.5,-29.9,8.25,-12], // Wing west facade
  [-30.1,8.25,-12.5,-29.9,10.1,-12], // Wing west facade
  [-30.1,10.1,-12.5,-29.9,10.56,-12], // Wing west facade
  [-30.1,7.2,-19.5,-29.9,8.25,-12.5], // Wing west facade
  [-30.1,10.1,-19.5,-29.9,10.56,-12.5], // Wing west facade
  [-30.1,7.2,-20,-29.9,8.25,-19.5], // Wing west facade
  [-30.1,8.25,-20,-29.9,10.1,-19.5], // Wing west facade
  [-30.1,10.1,-20,-29.9,10.56,-19.5], // Wing west facade
  [-21.1,7.2,-12.45,-20.9,8.45,-12], // Wing room corridor wall
  [-21.1,8.45,-12.45,-20.9,9.55,-12], // Wing room corridor wall
  [-21.1,9.55,-12.45,-20.9,10.1,-12], // Wing room corridor wall
  [-21.1,10.1,-12.45,-20.9,10.56,-12], // Wing room corridor wall
  [-21.1,9.55,-13.75,-20.9,10.1,-12.45], // Wing room corridor wall
  [-21.1,10.1,-13.75,-20.9,10.56,-12.45], // Wing room corridor wall
  [-21.1,7.2,-14.4,-20.9,8.45,-13.75], // Wing room corridor wall
  [-21.1,8.45,-14.4,-20.9,9.55,-13.75], // Wing room corridor wall
  [-21.1,9.55,-14.4,-20.9,10.1,-13.75], // Wing room corridor wall
  [-21.1,10.1,-14.4,-20.9,10.56,-13.75], // Wing room corridor wall
  [-21.1,7.2,-19.45,-20.9,8.45,-14.4], // Wing room corridor wall
  [-21.1,10.1,-19.45,-20.9,10.56,-14.4], // Wing room corridor wall
  [-21.1,7.2,-20,-20.9,8.45,-19.45], // Wing room corridor wall
  [-21.1,8.45,-20,-20.9,9.55,-19.45], // Wing room corridor wall
  [-21.1,9.55,-20,-20.9,10.1,-19.45], // Wing room corridor wall
  [-21.1,10.1,-20,-20.9,10.56,-19.45], // Wing room corridor wall
  [-30,7.2,-20.1,-21,10.56,-19.9], // Wing cross partition
  [-18.1,7.2,-12.6,-17.9,8.3,-12], // Wing courtyard facade
  [-18.1,8.3,-12.6,-17.9,10.1,-12], // Wing courtyard facade
  [-18.1,10.1,-12.6,-17.9,10.56,-12], // Wing courtyard facade
  [-18.1,7.2,-19.4,-17.9,8.3,-12.6], // Wing courtyard facade
  [-18.1,10.1,-19.4,-17.9,10.56,-12.6], // Wing courtyard facade
  [-18.1,7.2,-20,-17.9,8.3,-19.4], // Wing courtyard facade
  [-18.1,8.3,-20,-17.9,10.1,-19.4], // Wing courtyard facade
  [-18.1,10.1,-20,-17.9,10.56,-19.4], // Wing courtyard facade
  [-30.1,7.2,-20.5,-29.9,8.5,-20], // Wing west facade
  [-30.1,8.5,-20.5,-29.9,10.1,-20], // Wing west facade
  [-30.1,10.1,-20.5,-29.9,10.56,-20], // Wing west facade
  [-30.1,7.2,-23.5,-29.9,8.5,-20.5], // Wing west facade
  [-30.1,10.1,-23.5,-29.9,10.56,-20.5], // Wing west facade
  [-30.1,7.2,-24,-29.9,8.5,-23.5], // Wing west facade
  [-30.1,8.5,-24,-29.9,10.1,-23.5], // Wing west facade
  [-30.1,10.1,-24,-29.9,10.56,-23.5], // Wing west facade
  [-21.1,7.2,-20.45,-20.9,9.55,-20], // Wing room corridor wall
  [-21.1,9.55,-20.45,-20.9,10.56,-20], // Wing room corridor wall
  [-21.1,9.55,-21.75,-20.9,10.56,-20.45], // Wing room corridor wall
  [-21.1,7.2,-24,-20.9,9.55,-21.75], // Wing room corridor wall
  [-21.1,9.55,-24,-20.9,10.56,-21.75], // Wing room corridor wall
  [-30,7.2,-24.1,-21,10.56,-23.9], // Wing cross partition
  [-29.75,7.2,-21.365,-26.75,9.3,-21.295], // Stall side
  [-26.78,7.2,-20.36,-26.72,9.25,-20.23], // Stall front
  [-26.78,9.25,-20.36,-26.72,9.3,-20.23], // Stall front
  [-26.78,9.25,-21.2,-26.72,9.3,-20.36], // Stall front
  [-26.78,7.2,-21.33,-26.72,9.25,-21.2], // Stall front
  [-26.78,9.25,-21.33,-26.72,9.3,-21.2], // Stall front
  [-29.435,7.2,-21.044,-28.64,8.144,-20.516000000000002], // Toilet pedestal
  [-29.75,7.2,-22.535,-26.75,9.3,-22.465], // Stall side
  [-26.78,7.2,-21.53,-26.72,9.25,-21.4], // Stall front
  [-26.78,9.25,-21.53,-26.72,9.3,-21.4], // Stall front
  [-26.78,9.25,-22.37,-26.72,9.3,-21.53], // Stall front
  [-26.78,7.2,-22.5,-26.72,9.25,-22.37], // Stall front
  [-26.78,9.25,-22.5,-26.72,9.3,-22.37], // Stall front
  [-29.435,7.2,-22.214000000000002,-28.64,8.144,-21.686000000000003], // Toilet pedestal
  [-29.75,7.2,-23.705,-26.75,9.3,-23.635], // Stall side
  [-26.78,7.2,-22.7,-26.72,9.25,-22.57], // Stall front
  [-26.78,9.25,-22.7,-26.72,9.3,-22.57], // Stall front
  [-26.78,9.25,-23.54,-26.72,9.3,-22.7], // Stall front
  [-26.78,7.2,-23.67,-26.72,9.25,-23.54], // Stall front
  [-26.78,9.25,-23.67,-26.72,9.3,-23.54], // Stall front
  [-29.435,7.2,-23.383999999999997,-28.64,8.144,-22.855999999999998], // Toilet pedestal
  [-25.785,7.88,-23.69,-25.055,8.12,-23.18], // Sculpted wash basin
  [-25.53,7.215,-23.635,-25.31,7.915,-23.395], // Basin pedestal
  [-24.145,7.88,-23.69,-23.415,8.12,-23.18], // Sculpted wash basin
  [-23.89,7.215,-23.635,-23.67,7.915,-23.395], // Basin pedestal
  [-30.1,7.2,-24.5,-29.9,8.5,-24], // Wing west facade
  [-30.1,8.5,-24.5,-29.9,10.1,-24], // Wing west facade
  [-30.1,10.1,-24.5,-29.9,10.56,-24], // Wing west facade
  [-30.1,7.2,-27.5,-29.9,8.5,-24.5], // Wing west facade
  [-30.1,10.1,-27.5,-29.9,10.56,-24.5], // Wing west facade
  [-30.1,7.2,-28,-29.9,8.5,-27.5], // Wing west facade
  [-30.1,8.5,-28,-29.9,10.1,-27.5], // Wing west facade
  [-30.1,10.1,-28,-29.9,10.56,-27.5], // Wing west facade
  [-21.1,7.2,-24.45,-20.9,9.55,-24], // Wing room corridor wall
  [-21.1,9.55,-24.45,-20.9,10.56,-24], // Wing room corridor wall
  [-21.1,9.55,-25.75,-20.9,10.56,-24.45], // Wing room corridor wall
  [-21.1,7.2,-28,-20.9,9.55,-25.75], // Wing room corridor wall
  [-21.1,9.55,-28,-20.9,10.56,-25.75], // Wing room corridor wall
  [-30,7.2,-28.1,-21,10.56,-27.9], // Wing cross partition
  [-29.75,7.2,-25.365,-26.75,9.3,-25.295], // Stall side
  [-26.78,7.2,-24.36,-26.72,9.25,-24.23], // Stall front
  [-26.78,9.25,-24.36,-26.72,9.3,-24.23], // Stall front
  [-26.78,9.25,-25.2,-26.72,9.3,-24.36], // Stall front
  [-26.78,7.2,-25.33,-26.72,9.25,-25.2], // Stall front
  [-26.78,9.25,-25.33,-26.72,9.3,-25.2], // Stall front
  [-29.435,7.2,-25.044,-28.64,8.144,-24.516000000000002], // Toilet pedestal
  [-29.75,7.2,-26.535,-26.75,9.3,-26.465], // Stall side
  [-26.78,7.2,-25.53,-26.72,9.25,-25.4], // Stall front
  [-26.78,9.25,-25.53,-26.72,9.3,-25.4], // Stall front
  [-26.78,9.25,-26.37,-26.72,9.3,-25.53], // Stall front
  [-26.78,7.2,-26.5,-26.72,9.25,-26.37], // Stall front
  [-26.78,9.25,-26.5,-26.72,9.3,-26.37], // Stall front
  [-29.435,7.2,-26.214000000000002,-28.64,8.144,-25.686000000000003], // Toilet pedestal
  [-29.75,7.2,-27.705,-26.75,9.3,-27.635], // Stall side
  [-26.78,7.2,-26.7,-26.72,9.25,-26.57], // Stall front
  [-26.78,9.25,-26.7,-26.72,9.3,-26.57], // Stall front
  [-26.78,9.25,-27.54,-26.72,9.3,-26.7], // Stall front
  [-26.78,7.2,-27.67,-26.72,9.25,-27.54], // Stall front
  [-26.78,9.25,-27.67,-26.72,9.3,-27.54], // Stall front
  [-29.435,7.2,-27.383999999999997,-28.64,8.144,-26.855999999999998], // Toilet pedestal
  [-25.785,7.88,-27.69,-25.055,8.12,-27.18], // Sculpted wash basin
  [-25.53,7.215,-27.635,-25.31,7.915,-27.395], // Basin pedestal
  [-24.145,7.88,-27.69,-23.415,8.12,-27.18], // Sculpted wash basin
  [-23.89,7.215,-27.635,-23.67,7.915,-27.395], // Basin pedestal
  [-18.1,7.2,-20.6,-17.9,8.3,-20], // Wing courtyard facade
  [-18.1,8.3,-20.6,-17.9,10.1,-20], // Wing courtyard facade
  [-18.1,10.1,-20.6,-17.9,10.56,-20], // Wing courtyard facade
  [-18.1,7.2,-27.4,-17.9,8.3,-20.6], // Wing courtyard facade
  [-18.1,10.1,-27.4,-17.9,10.56,-20.6], // Wing courtyard facade
  [-18.1,7.2,-28,-17.9,8.3,-27.4], // Wing courtyard facade
  [-18.1,8.3,-28,-17.9,10.1,-27.4], // Wing courtyard facade
  [-18.1,10.1,-28,-17.9,10.56,-27.4], // Wing courtyard facade
  [-21,7.2,-28.1,-20.6,8.3,-27.9], // Wing north end
  [-21,8.3,-28.1,-20.6,10.1,-27.9], // Wing north end
  [-21,10.1,-28.1,-20.6,10.56,-27.9], // Wing north end
  [-20.6,7.2,-28.1,-18.6,8.3,-27.9], // Wing north end
  [-20.6,10.1,-28.1,-18.6,10.56,-27.9], // Wing north end
  [-18.6,7.2,-28.1,-18,8.3,-27.9], // Wing north end
  [-18.6,8.3,-28.1,-18,10.1,-27.9], // Wing north end
  [-18.6,10.1,-28.1,-18,10.56,-27.9], // Wing north end
  [-30.1,0,3.6,-29.9,1,8], // Stair outside wall
  [-30.1,1,3.6,-29.9,2.85,8], // Stair outside wall
  [-30.1,2.85,3.6,-29.9,3.6,8], // Stair outside wall
  [-30.1,0,0.3,-29.9,1,3.6], // Stair outside wall
  [-30.1,2.85,0.3,-29.9,3.6,3.6], // Stair outside wall
  [-30.1,0,-4,-29.9,1,0.3], // Stair outside wall
  [-30.1,1,-4,-29.9,2.85,0.3], // Stair outside wall
  [-30.1,2.85,-4,-29.9,3.6,0.3], // Stair outside wall
  [-24.1,0,-1.25,-23.9,2.8,-1], // Stair inner wall
  [-24.1,2.8,-1.25,-23.9,3.6,-1], // Stair inner wall
  [-24.1,2.8,-3.8,-23.9,3.6,-1.25], // Stair inner wall
  [-24.1,0,-4,-23.9,2.8,-3.8], // Stair inner wall
  [-24.1,2.8,-4,-23.9,3.6,-3.8], // Stair inner wall
  [-24.1,3.36,-1,-23.9,3.6,8], // Shared wall upper closure
  [-30,3.36,-4.1,-24,3.6,-3.9], // Shared rear upper closure
  [-30,0,7.9,-29.4,1.1,8.1], // Stair front wall
  [-30,1.1,7.9,-29.4,2.85,8.1], // Stair front wall
  [-30,2.85,7.9,-29.4,3.6,8.1], // Stair front wall
  [-29.4,0,7.9,-24.6,1.1,8.1], // Stair front wall
  [-29.4,2.85,7.9,-24.6,3.6,8.1], // Stair front wall
  [-24.6,0,7.9,-24,1.1,8.1], // Stair front wall
  [-24.6,1.1,7.9,-24,2.85,8.1], // Stair front wall
  [-24.6,2.85,7.9,-24,3.6,8.1], // Stair front wall
  [-27.42,0,-1.1,-26.58,3.6,2], // Stair central guard
  [-29.9,0,-1.1,-29.425,3.6,2], // Stair edge upstand
  [-24.575,0,-1.1,-24.1,3.6,2], // Stair edge upstand
  [-29.9,0,-1.14,-29.425,1.2,-1.06], // Rear landing well guard
  [-27.475,0,-1.14,-26.525,1.2,-1.06], // Rear landing well guard
  [-24.575,0,-1.14,-24.1,1.2,-1.06], // Rear landing well guard
  [-29.9,1.8,3.76,-24.1,3,3.84], // Landing guard
  [-30.1,3.6,3.6,-29.9,4.6,8], // Stair outside wall
  [-30.1,4.6,3.6,-29.9,6.45,8], // Stair outside wall
  [-30.1,6.45,3.6,-29.9,7.2,8], // Stair outside wall
  [-30.1,3.6,0.3,-29.9,4.6,3.6], // Stair outside wall
  [-30.1,6.45,0.3,-29.9,7.2,3.6], // Stair outside wall
  [-30.1,3.6,-4,-29.9,4.6,0.3], // Stair outside wall
  [-30.1,4.6,-4,-29.9,6.45,0.3], // Stair outside wall
  [-30.1,6.45,-4,-29.9,7.2,0.3], // Stair outside wall
  [-24.1,3.6,-1.25,-23.9,6.4,-1], // Stair inner wall
  [-24.1,6.4,-1.25,-23.9,7.2,-1], // Stair inner wall
  [-24.1,6.4,-3.8,-23.9,7.2,-1.25], // Stair inner wall
  [-24.1,3.6,-4,-23.9,6.4,-3.8], // Stair inner wall
  [-24.1,6.4,-4,-23.9,7.2,-3.8], // Stair inner wall
  [-24.1,6.96,-1,-23.9,7.2,8], // Shared wall upper closure
  [-30,6.96,-4.1,-24,7.2,-3.9], // Shared rear upper closure
  [-30,3.6,7.9,-29.4,4.7,8.1], // Stair front wall
  [-30,4.7,7.9,-29.4,6.45,8.1], // Stair front wall
  [-30,6.45,7.9,-29.4,7.2,8.1], // Stair front wall
  [-29.4,3.6,7.9,-24.6,4.7,8.1], // Stair front wall
  [-29.4,6.45,7.9,-24.6,7.2,8.1], // Stair front wall
  [-24.6,3.6,7.9,-24,4.7,8.1], // Stair front wall
  [-24.6,4.7,7.9,-24,6.45,8.1], // Stair front wall
  [-24.6,6.45,7.9,-24,7.2,8.1], // Stair front wall
  [-27.42,3.6,-1.1,-26.58,7.2,2], // Stair central guard
  [-29.9,3.6,-1.1,-29.425,7.2,2], // Stair edge upstand
  [-24.575,3.6,-1.1,-24.1,7.2,2], // Stair edge upstand
  [-29.9,3.6,-1.14,-29.425,4.8,-1.06], // Rear landing well guard
  [-27.475,3.6,-1.14,-26.525,4.8,-1.06], // Rear landing well guard
  [-24.575,3.6,-1.14,-24.1,4.8,-1.06], // Rear landing well guard
  [-29.9,5.4,3.76,-24.1,6.6,3.84], // Landing guard
  [-30.1,7.2,3.6,-29.9,8.2,8], // Stair outside wall
  [-30.1,8.2,3.6,-29.9,10.05,8], // Stair outside wall
  [-30.1,10.05,3.6,-29.9,10.8,8], // Stair outside wall
  [-30.1,7.2,0.3,-29.9,8.2,3.6], // Stair outside wall
  [-30.1,10.05,0.3,-29.9,10.8,3.6], // Stair outside wall
  [-30.1,7.2,-4,-29.9,8.2,0.3], // Stair outside wall
  [-30.1,8.2,-4,-29.9,10.05,0.3], // Stair outside wall
  [-30.1,10.05,-4,-29.9,10.8,0.3], // Stair outside wall
  [-24.1,7.2,-1.25,-23.9,10,-1], // Stair inner wall
  [-24.1,10,-1.25,-23.9,10.8,-1], // Stair inner wall
  [-24.1,10,-3.8,-23.9,10.8,-1.25], // Stair inner wall
  [-24.1,7.2,-4,-23.9,10,-3.8], // Stair inner wall
  [-24.1,10,-4,-23.9,10.8,-3.8], // Stair inner wall
  [-24.1,10.56,-1,-23.9,10.8,8], // Shared wall upper closure
  [-30,10.56,-4.1,-24,10.8,-3.9], // Shared rear upper closure
  [-30,7.2,7.9,-29.4,8.3,8.1], // Stair front wall
  [-30,8.3,7.9,-29.4,10.05,8.1], // Stair front wall
  [-30,10.05,7.9,-29.4,10.8,8.1], // Stair front wall
  [-29.4,7.2,7.9,-24.6,8.3,8.1], // Stair front wall
  [-29.4,10.05,7.9,-24.6,10.8,8.1], // Stair front wall
  [-24.6,7.2,7.9,-24,8.3,8.1], // Stair front wall
  [-24.6,8.3,7.9,-24,10.05,8.1], // Stair front wall
  [-24.6,10.05,7.9,-24,10.8,8.1], // Stair front wall
  [-27.42,7.2,-1.1,-26.58,10.8,2], // Stair central guard
  [-29.9,7.2,-1.1,-29.425,10.8,2], // Stair edge upstand
  [-24.575,7.2,-1.1,-24.1,10.8,2], // Stair edge upstand
  [-29.9,7.2,-1.14,-29.425,8.4,-1.06], // Rear landing well guard
  [-27.475,7.2,-1.14,-26.525,8.4,-1.06], // Rear landing well guard
  [-24.575,7.2,-1.14,-24.1,8.4,-1.06], // Rear landing well guard
  [-29.9,9,3.76,-24.1,10.2,3.84], // Landing guard
  [-30.1,10.8,3.6,-29.9,11.8,8], // Stair outside wall
  [-30.1,11.8,3.6,-29.9,13.65,8], // Stair outside wall
  [-30.1,13.65,3.6,-29.9,14.105,8], // Stair outside wall
  [-30.1,10.8,0.3,-29.9,11.8,3.6], // Stair outside wall
  [-30.1,13.65,0.3,-29.9,14.105,3.6], // Stair outside wall
  [-30.1,10.8,-4,-29.9,11.8,0.3], // Stair outside wall
  [-30.1,11.8,-4,-29.9,13.65,0.3], // Stair outside wall
  [-30.1,13.65,-4,-29.9,14.105,0.3], // Stair outside wall
  [-24.1,10.8,-1.25,-23.9,13.6,8], // Stair inner wall
  [-24.1,13.6,-1.25,-23.9,14.105,8], // Stair inner wall
  [-24.1,13.6,-3.8,-23.9,14.105,-1.25], // Stair inner wall
  [-24.1,10.8,-4,-23.9,13.6,-3.8], // Stair inner wall
  [-24.1,13.6,-4,-23.9,14.105,-3.8], // Stair inner wall
  [-24.1,13.18,-3.8,-23.9,13.6,-1.25], // Continuous door header
  [-30,10.8,-4.1,-24,14.105,-3.9], // Stair rear wall
  [-30,10.8,7.9,-29.4,11.9,8.1], // Stair front wall
  [-30,11.9,7.9,-29.4,13.65,8.1], // Stair front wall
  [-30,13.65,7.9,-29.4,14.105,8.1], // Stair front wall
  [-29.4,10.8,7.9,-24.6,11.9,8.1], // Stair front wall
  [-29.4,13.65,7.9,-24.6,14.105,8.1], // Stair front wall
  [-24.6,10.8,7.9,-24,11.9,8.1], // Stair front wall
  [-24.6,11.9,7.9,-24,13.65,8.1], // Stair front wall
  [-24.6,13.65,7.9,-24,14.105,8.1], // Stair front wall
  [-27.42,10.8,-1.1,-26.58,11.95,2], // Stair central roof guard
  [-29.9,10.8,-1.14,-26.6,12,-1.06], // Roof landing well guard
  [-24.575,10.8,-1.14,-24.1,12,-1.06], // Roof landing well guard
  [29.9,0,3.6,30.1,1,8], // Stair outside wall
  [29.9,1,3.6,30.1,2.85,8], // Stair outside wall
  [29.9,2.85,3.6,30.1,3.6,8], // Stair outside wall
  [29.9,0,0.3,30.1,1,3.6], // Stair outside wall
  [29.9,2.85,0.3,30.1,3.6,3.6], // Stair outside wall
  [29.9,0,-4,30.1,1,0.3], // Stair outside wall
  [29.9,1,-4,30.1,2.85,0.3], // Stair outside wall
  [29.9,2.85,-4,30.1,3.6,0.3], // Stair outside wall
  [23.9,0,-1.25,24.1,2.8,-1], // Stair inner wall
  [23.9,2.8,-1.25,24.1,3.6,-1], // Stair inner wall
  [23.9,2.8,-3.8,24.1,3.6,-1.25], // Stair inner wall
  [23.9,0,-4,24.1,2.8,-3.8], // Stair inner wall
  [23.9,2.8,-4,24.1,3.6,-3.8], // Stair inner wall
  [23.9,3.36,-1,24.1,3.6,8], // Shared wall upper closure
  [24,0,-4.1,30,3.6,-3.9], // Stair rear wall
  [24,0,7.9,24.6,1.1,8.1], // Stair front wall
  [24,1.1,7.9,24.6,2.85,8.1], // Stair front wall
  [24,2.85,7.9,24.6,3.6,8.1], // Stair front wall
  [24.6,0,7.9,29.4,1.1,8.1], // Stair front wall
  [24.6,2.85,7.9,29.4,3.6,8.1], // Stair front wall
  [29.4,0,7.9,30,1.1,8.1], // Stair front wall
  [29.4,1.1,7.9,30,2.85,8.1], // Stair front wall
  [29.4,2.85,7.9,30,3.6,8.1], // Stair front wall
  [26.58,0,-1.1,27.42,3.6,2], // Stair central guard
  [24.1,0,-1.1,24.575,3.6,2], // Stair edge upstand
  [29.425,0,-1.1,29.9,3.6,2], // Stair edge upstand
  [24.1,0,-1.14,24.575,1.2,-1.06], // Rear landing well guard
  [26.525,0,-1.14,27.475,1.2,-1.06], // Rear landing well guard
  [29.425,0,-1.14,29.9,1.2,-1.06], // Rear landing well guard
  [24.1,1.8,3.76,29.9,3,3.84], // Landing guard
  [29.9,3.6,3.6,30.1,4.6,8], // Stair outside wall
  [29.9,4.6,3.6,30.1,6.45,8], // Stair outside wall
  [29.9,6.45,3.6,30.1,7.2,8], // Stair outside wall
  [29.9,3.6,0.3,30.1,4.6,3.6], // Stair outside wall
  [29.9,6.45,0.3,30.1,7.2,3.6], // Stair outside wall
  [29.9,3.6,-4,30.1,4.6,0.3], // Stair outside wall
  [29.9,4.6,-4,30.1,6.45,0.3], // Stair outside wall
  [29.9,6.45,-4,30.1,7.2,0.3], // Stair outside wall
  [23.9,3.6,-1.25,24.1,6.4,-1], // Stair inner wall
  [23.9,6.4,-1.25,24.1,7.2,-1], // Stair inner wall
  [23.9,6.4,-3.8,24.1,7.2,-1.25], // Stair inner wall
  [23.9,3.6,-4,24.1,6.4,-3.8], // Stair inner wall
  [23.9,6.4,-4,24.1,7.2,-3.8], // Stair inner wall
  [23.9,6.96,-1,24.1,7.2,8], // Shared wall upper closure
  [24,3.6,-4.1,30,7.2,-3.9], // Stair rear wall
  [24,3.6,7.9,24.6,4.7,8.1], // Stair front wall
  [24,4.7,7.9,24.6,6.45,8.1], // Stair front wall
  [24,6.45,7.9,24.6,7.2,8.1], // Stair front wall
  [24.6,3.6,7.9,29.4,4.7,8.1], // Stair front wall
  [24.6,6.45,7.9,29.4,7.2,8.1], // Stair front wall
  [29.4,3.6,7.9,30,4.7,8.1], // Stair front wall
  [29.4,4.7,7.9,30,6.45,8.1], // Stair front wall
  [29.4,6.45,7.9,30,7.2,8.1], // Stair front wall
  [26.58,3.6,-1.1,27.42,7.2,2], // Stair central guard
  [24.1,3.6,-1.1,24.575,7.2,2], // Stair edge upstand
  [29.425,3.6,-1.1,29.9,7.2,2], // Stair edge upstand
  [24.1,3.6,-1.14,24.575,4.8,-1.06], // Rear landing well guard
  [26.525,3.6,-1.14,27.475,4.8,-1.06], // Rear landing well guard
  [29.425,3.6,-1.14,29.9,4.8,-1.06], // Rear landing well guard
  [24.1,5.4,3.76,29.9,6.6,3.84], // Landing guard
  [29.9,7.2,3.6,30.1,8.2,8], // Stair outside wall
  [29.9,8.2,3.6,30.1,10.05,8], // Stair outside wall
  [29.9,10.05,3.6,30.1,10.8,8], // Stair outside wall
  [29.9,7.2,0.3,30.1,8.2,3.6], // Stair outside wall
  [29.9,10.05,0.3,30.1,10.8,3.6], // Stair outside wall
  [29.9,7.2,-4,30.1,8.2,0.3], // Stair outside wall
  [29.9,8.2,-4,30.1,10.05,0.3], // Stair outside wall
  [29.9,10.05,-4,30.1,10.8,0.3], // Stair outside wall
  [23.9,7.2,-1.25,24.1,10,-1], // Stair inner wall
  [23.9,10,-1.25,24.1,10.8,-1], // Stair inner wall
  [23.9,10,-3.8,24.1,10.8,-1.25], // Stair inner wall
  [23.9,7.2,-4,24.1,10,-3.8], // Stair inner wall
  [23.9,10,-4,24.1,10.8,-3.8], // Stair inner wall
  [23.9,10.56,-1,24.1,10.8,8], // Shared wall upper closure
  [24,7.2,-4.1,30,10.8,-3.9], // Stair rear wall
  [24,7.2,7.9,24.6,8.3,8.1], // Stair front wall
  [24,8.3,7.9,24.6,10.05,8.1], // Stair front wall
  [24,10.05,7.9,24.6,10.8,8.1], // Stair front wall
  [24.6,7.2,7.9,29.4,8.3,8.1], // Stair front wall
  [24.6,10.05,7.9,29.4,10.8,8.1], // Stair front wall
  [29.4,7.2,7.9,30,8.3,8.1], // Stair front wall
  [29.4,8.3,7.9,30,10.05,8.1], // Stair front wall
  [29.4,10.05,7.9,30,10.8,8.1], // Stair front wall
  [26.58,7.2,-1.1,27.42,10.8,2], // Stair central guard
  [24.1,7.2,-1.1,24.575,10.8,2], // Stair edge upstand
  [29.425,7.2,-1.1,29.9,10.8,2], // Stair edge upstand
  [24.1,7.2,-1.14,24.575,8.4,-1.06], // Rear landing well guard
  [26.525,7.2,-1.14,27.475,8.4,-1.06], // Rear landing well guard
  [29.425,7.2,-1.14,29.9,8.4,-1.06], // Rear landing well guard
  [24.1,9,3.76,29.9,10.2,3.84], // Landing guard
  [29.9,10.8,3.6,30.1,11.8,8], // Stair outside wall
  [29.9,11.8,3.6,30.1,13.65,8], // Stair outside wall
  [29.9,13.65,3.6,30.1,14.105,8], // Stair outside wall
  [29.9,10.8,0.3,30.1,11.8,3.6], // Stair outside wall
  [29.9,13.65,0.3,30.1,14.105,3.6], // Stair outside wall
  [29.9,10.8,-4,30.1,11.8,0.3], // Stair outside wall
  [29.9,11.8,-4,30.1,13.65,0.3], // Stair outside wall
  [29.9,13.65,-4,30.1,14.105,0.3], // Stair outside wall
  [23.9,10.8,-1.25,24.1,13.6,8], // Stair inner wall
  [23.9,13.6,-1.25,24.1,14.105,8], // Stair inner wall
  [23.9,13.6,-3.8,24.1,14.105,-1.25], // Stair inner wall
  [23.9,10.8,-4,24.1,13.6,-3.8], // Stair inner wall
  [23.9,13.6,-4,24.1,14.105,-3.8], // Stair inner wall
  [23.9,13.18,-3.8,24.1,13.6,-1.25], // Continuous door header
  [24,10.8,-4.1,30,14.105,-3.9], // Stair rear wall
  [24,10.8,7.9,24.6,11.9,8.1], // Stair front wall
  [24,11.9,7.9,24.6,13.65,8.1], // Stair front wall
  [24,13.65,7.9,24.6,14.105,8.1], // Stair front wall
  [24.6,10.8,7.9,29.4,11.9,8.1], // Stair front wall
  [24.6,13.65,7.9,29.4,14.105,8.1], // Stair front wall
  [29.4,10.8,7.9,30,11.9,8.1], // Stair front wall
  [29.4,11.9,7.9,30,13.65,8.1], // Stair front wall
  [29.4,13.65,7.9,30,14.105,8.1], // Stair front wall
  [26.58,10.8,-1.1,27.42,11.95,2], // Stair central roof guard
  [24.1,10.8,-1.14,27.4,12,-1.06], // Roof landing well guard
  [29.425,10.8,-1.14,29.9,12,-1.06], // Roof landing well guard
  [-14.14,0,-25,-13.86,2.9,-24], // Gym west
  [-14.14,2.9,-25,-13.86,7.6,-24], // Gym west
  [-14.14,2.9,-28,-13.86,7.6,-25], // Gym west
  [-14.14,0,-44,-13.86,2.9,-28], // Gym west
  [-14.14,2.9,-44,-13.86,7.6,-28], // Gym west
  [-14.14,2.38,-28,-13.86,2.9,-25], // Continuous door header
  [11.86,0,-27,12.14,4.8,-24], // Gym east
  [11.86,4.8,-27,12.14,6.8,-24], // Gym east
  [11.86,6.8,-27,12.14,7.6,-24], // Gym east
  [11.86,0,-41,12.14,4.8,-27], // Gym east
  [11.86,6.8,-41,12.14,7.6,-27], // Gym east
  [11.86,0,-44,12.14,4.8,-41], // Gym east
  [11.86,4.8,-44,12.14,6.8,-41], // Gym east
  [11.86,6.8,-44,12.14,7.6,-41], // Gym east
  [11.9885,4.8,-41,12.0115,6.8,-27], // Gym high east windows
  [-14,0,-24.14,-12,2.8,-23.86], // Gym south
  [-14,2.8,-24.14,-12,4.8,-23.86], // Gym south
  [-14,4.8,-24.14,-12,6.8,-23.86], // Gym south
  [-14,6.8,-24.14,-12,7.6,-23.86], // Gym south
  [-12,0,-24.14,-3,2.8,-23.86], // Gym south
  [-12,2.8,-24.14,-3,4.8,-23.86], // Gym south
  [-12,6.8,-24.14,-3,7.6,-23.86], // Gym south
  [-3,0,-24.14,-1.2,2.8,-23.86], // Gym south
  [-3,2.8,-24.14,-1.2,4.8,-23.86], // Gym south
  [-3,4.8,-24.14,-1.2,6.8,-23.86], // Gym south
  [-3,6.8,-24.14,-1.2,7.6,-23.86], // Gym south
  [-1.2,2.8,-24.14,1.2,4.8,-23.86], // Gym south
  [-1.2,4.8,-24.14,1.2,6.8,-23.86], // Gym south
  [-1.2,6.8,-24.14,1.2,7.6,-23.86], // Gym south
  [1.2,0,-24.14,3,2.8,-23.86], // Gym south
  [1.2,2.8,-24.14,3,4.8,-23.86], // Gym south
  [1.2,4.8,-24.14,3,6.8,-23.86], // Gym south
  [1.2,6.8,-24.14,3,7.6,-23.86], // Gym south
  [3,0,-24.14,10,2.8,-23.86], // Gym south
  [3,2.8,-24.14,10,4.8,-23.86], // Gym south
  [3,6.8,-24.14,10,7.6,-23.86], // Gym south
  [10,0,-24.14,12,2.8,-23.86], // Gym south
  [10,2.8,-24.14,12,4.8,-23.86], // Gym south
  [10,4.8,-24.14,12,6.8,-23.86], // Gym south
  [10,6.8,-24.14,12,7.6,-23.86], // Gym south
  [-1.2,2.38,-24.14,1.2,2.8,-23.86], // Continuous door header
  [-12,4.8,-24.0115,-3,6.8,-23.9885], // Gym clerestory west
  [3,4.8,-24.0115,10,6.8,-23.9885], // Gym clerestory east
  [-14,0,-44.14,12,7.6,-43.86], // Gym north
  [-18,0,-25.1,-17.8,1.1,-24.9], // Link south
  [-18,1.1,-25.1,-17.8,2.8,-24.9], // Link south
  [-18,2.8,-25.1,-17.8,3.1,-24.9], // Link south
  [-17.8,0,-25.1,-14.2,1.1,-24.9], // Link south
  [-17.8,2.8,-25.1,-14.2,3.1,-24.9], // Link south
  [-14.2,0,-25.1,-14,1.1,-24.9], // Link south
  [-14.2,1.1,-25.1,-14,2.8,-24.9], // Link south
  [-14.2,2.8,-25.1,-14,3.1,-24.9], // Link south
  [-18,0,-28.1,-17.8,1.1,-27.9], // Link north
  [-18,1.1,-28.1,-17.8,2.8,-27.9], // Link north
  [-18,2.8,-28.1,-17.8,3.1,-27.9], // Link north
  [-17.8,0,-28.1,-14.2,1.1,-27.9], // Link north
  [-17.8,2.8,-28.1,-14.2,3.1,-27.9], // Link north
  [-14.2,0,-28.1,-14,1.1,-27.9], // Link north
  [-14.2,1.1,-28.1,-14,2.8,-27.9], // Link north
  [-14.2,2.8,-28.1,-14,3.1,-27.9], // Link north
  [-9.5,0,-43.85,7.5,0.7,-41.15], // Stage
  [-24,10.8,7.96,24,12,8.04], // Roof perimeter
  [-18,10.8,-4.04,24,12,-3.96], // Roof perimeter
  [-18.04,10.8,-28,-17.96,12,-4], // Roof perimeter
  [-30,10.8,-28.04,-18,12,-27.96], // Roof perimeter
  [-30.04,10.8,-28,-29.96,12,-4], // Roof perimeter
  [-12.75,10.8,3.4,-11.25,11.9,4.6], // Roof ventilation
  [-8.75,10.8,3.4,-7.25,11.9,4.6], // Roof ventilation
  [-14.9,0,-16.5,-11.1,0.46,-9.5], // Garden planter
  [-13.2,0,-10.9,-12.8,2.58,-10.5], // Tree trunk
  [-13.2,0,-15.5,-12.8,2.58,-15.1], // Tree trunk
  [5.1,0,-16.5,8.9,0.46,-9.5], // Garden planter
  [6.8,0,-10.9,7.2,2.58,-10.5], // Tree trunk
  [6.8,0,-15.5,7.2,2.58,-15.1], // Tree trunk
  [-39.2,0,7.8,-38.8,3.6,8.2], // Tree trunk
  [-39.2,0,-3.2,-38.8,3.9,-2.8], // Tree trunk
  [-39.2,0,-17.2,-38.8,3.6,-16.8], // Tree trunk
  [-36.2,0,-33.2,-35.8,3.6,-32.8], // Tree trunk
  [19.8,0,16.8,20.2,3.3,17.2], // Tree trunk
  [35.8,0,15.8,36.2,3.6,16.2], // Tree trunk
  [57.8,0,-51.2,58.2,3.6,-50.8], // Tree trunk
  [-7.2,0,17.8,-6.8,3,18.2], // Tree trunk
  [-8.065,0.025,-12.34,-7.515,0.475,-12.22], // Bench leg
  [-8.065,0.025,-13.78,-7.515,0.475,-13.66], // Bench leg
  [2.935,0.025,-12.34,3.485,0.475,-12.22], // Bench leg
  [2.935,0.025,-13.78,3.485,0.475,-13.66], // Bench leg
  [-44.04,0,-56,-43.96,1.2,21], // Campus fence
  [69.96,0,-56,70.04,1.2,21], // Campus fence
  [-44,0,-56.04,70,1.2,-55.96], // Campus fence
  [-44,0,20.96,-8,1.2,21.04], // Front fence
  [0,0,20.96,70,1.2,21.04], // Front fence
  [-8.325,0,20.675,-7.675,2.5,21.325], // Entrance gate pier
  [-0.325,0,20.675,0.325,2.5,21.325], // Entrance gate pier
  [-8.21,0,11.14,-7.99,2.9,11.36], // Canopy column
  [-0.01,0,11.14,0.21,2.9,11.36], // Canopy column
  [-24.1,0,7.9,-23.9,3.36,8.1], // Joined wall corner
  [-16.1,0,7.9,-15.9,3.36,8.1], // Joined wall corner
  [-24.1,0,-1.1,-23.9,3.36,-0.9], // Joined wall corner
  [-16.1,0,-1.1,-15.9,3.36,-0.9], // Joined wall corner
  [-21.1,0,-4.1,-20.9,3.36,-3.9], // Joined wall corner
  [-18.1,0,-4.1,-17.9,3.36,-3.9], // Joined wall corner
  [-24.1,0,-4.1,-23.9,3.36,-3.9], // Joined wall corner
  [-8.1,0,7.9,-7.9,3.36,8.1], // Joined wall corner
  [-8.1,0,-1.1,-7.9,3.36,-0.9], // Joined wall corner
  [-0.1,0,7.9,0.1,3.36,8.1], // Joined wall corner
  [-0.1,0,-1.1,0.1,3.36,-0.9], // Joined wall corner
  [7.9,0,7.9,8.1,3.36,8.1], // Joined wall corner
  [7.9,0,-1.1,8.1,3.36,-0.9], // Joined wall corner
  [15.9,0,7.9,16.1,3.36,8.1], // Joined wall corner
  [15.9,0,-1.1,16.1,3.36,-0.9], // Joined wall corner
  [23.9,0,7.9,24.1,3.36,8.1], // Joined wall corner
  [23.9,0,-1.1,24.1,3.36,-0.9], // Joined wall corner
  [23.9,0,-4.1,24.1,3.36,-3.9], // Joined wall corner
  [-24.1,3.6,7.9,-23.9,6.96,8.1], // Joined wall corner
  [-16.1,3.6,7.9,-15.9,6.96,8.1], // Joined wall corner
  [-24.1,3.6,-1.1,-23.9,6.96,-0.9], // Joined wall corner
  [-16.1,3.6,-1.1,-15.9,6.96,-0.9], // Joined wall corner
  [-21.1,3.6,-4.1,-20.9,6.96,-3.9], // Joined wall corner
  [-18.1,3.6,-4.1,-17.9,6.96,-3.9], // Joined wall corner
  [-24.1,3.6,-4.1,-23.9,6.96,-3.9], // Joined wall corner
  [-8.1,3.6,7.9,-7.9,6.96,8.1], // Joined wall corner
  [-8.1,3.6,-1.1,-7.9,6.96,-0.9], // Joined wall corner
  [-0.1,3.6,7.9,0.1,6.96,8.1], // Joined wall corner
  [-0.1,3.6,-1.1,0.1,6.96,-0.9], // Joined wall corner
  [7.9,3.6,7.9,8.1,6.96,8.1], // Joined wall corner
  [7.9,3.6,-1.1,8.1,6.96,-0.9], // Joined wall corner
  [15.9,3.6,7.9,16.1,6.96,8.1], // Joined wall corner
  [15.9,3.6,-1.1,16.1,6.96,-0.9], // Joined wall corner
  [23.9,3.6,7.9,24.1,6.96,8.1], // Joined wall corner
  [23.9,3.6,-1.1,24.1,6.96,-0.9], // Joined wall corner
  [23.9,3.6,-4.1,24.1,6.96,-3.9], // Joined wall corner
  [-24.1,7.2,7.9,-23.9,10.56,8.1], // Joined wall corner
  [-16.1,7.2,7.9,-15.9,10.56,8.1], // Joined wall corner
  [-24.1,7.2,-1.1,-23.9,10.56,-0.9], // Joined wall corner
  [-16.1,7.2,-1.1,-15.9,10.56,-0.9], // Joined wall corner
  [-21.1,7.2,-4.1,-20.9,10.56,-3.9], // Joined wall corner
  [-18.1,7.2,-4.1,-17.9,10.56,-3.9], // Joined wall corner
  [-24.1,7.2,-4.1,-23.9,10.56,-3.9], // Joined wall corner
  [-8.1,7.2,7.9,-7.9,10.56,8.1], // Joined wall corner
  [-8.1,7.2,-1.1,-7.9,10.56,-0.9], // Joined wall corner
  [-0.1,7.2,7.9,0.1,10.56,8.1], // Joined wall corner
  [-0.1,7.2,-1.1,0.1,10.56,-0.9], // Joined wall corner
  [7.9,7.2,7.9,8.1,10.56,8.1], // Joined wall corner
  [7.9,7.2,-1.1,8.1,10.56,-0.9], // Joined wall corner
  [15.9,7.2,7.9,16.1,10.56,8.1], // Joined wall corner
  [15.9,7.2,-1.1,16.1,10.56,-0.9], // Joined wall corner
  [23.9,7.2,7.9,24.1,10.56,8.1], // Joined wall corner
  [23.9,7.2,-1.1,24.1,10.56,-0.9], // Joined wall corner
  [23.9,7.2,-4.1,24.1,10.56,-3.9], // Joined wall corner
  [-30.1,0,-4.1,-29.9,3.36,-3.9], // Joined wall corner
  [-30.1,0,-12.1,-29.9,3.36,-11.9], // Joined wall corner
  [-21.1,0,-12.1,-20.9,3.36,-11.9], // Joined wall corner
  [-30.1,0,-20.1,-29.9,3.36,-19.9], // Joined wall corner
  [-21.1,0,-20.1,-20.9,3.36,-19.9], // Joined wall corner
  [-30.1,0,-24.1,-29.9,3.36,-23.9], // Joined wall corner
  [-21.1,0,-24.1,-20.9,3.36,-23.9], // Joined wall corner
  [-30.1,0,-28.1,-29.9,3.36,-27.9], // Joined wall corner
  [-21.1,0,-28.1,-20.9,3.36,-27.9], // Joined wall corner
  [-18.1,0,-28.1,-17.9,3.36,-27.9], // Joined wall corner
  [-30.1,3.6,-4.1,-29.9,6.96,-3.9], // Joined wall corner
  [-30.1,3.6,-12.1,-29.9,6.96,-11.9], // Joined wall corner
  [-21.1,3.6,-12.1,-20.9,6.96,-11.9], // Joined wall corner
  [-30.1,3.6,-20.1,-29.9,6.96,-19.9], // Joined wall corner
  [-21.1,3.6,-20.1,-20.9,6.96,-19.9], // Joined wall corner
  [-30.1,3.6,-24.1,-29.9,6.96,-23.9], // Joined wall corner
  [-21.1,3.6,-24.1,-20.9,6.96,-23.9], // Joined wall corner
  [-30.1,3.6,-28.1,-29.9,6.96,-27.9], // Joined wall corner
  [-21.1,3.6,-28.1,-20.9,6.96,-27.9], // Joined wall corner
  [-18.1,3.6,-28.1,-17.9,6.96,-27.9], // Joined wall corner
  [-30.1,7.2,-4.1,-29.9,10.56,-3.9], // Joined wall corner
  [-30.1,7.2,-12.1,-29.9,10.56,-11.9], // Joined wall corner
  [-21.1,7.2,-12.1,-20.9,10.56,-11.9], // Joined wall corner
  [-30.1,7.2,-20.1,-29.9,10.56,-19.9], // Joined wall corner
  [-21.1,7.2,-20.1,-20.9,10.56,-19.9], // Joined wall corner
  [-30.1,7.2,-24.1,-29.9,10.56,-23.9], // Joined wall corner
  [-21.1,7.2,-24.1,-20.9,10.56,-23.9], // Joined wall corner
  [-30.1,7.2,-28.1,-29.9,10.56,-27.9], // Joined wall corner
  [-21.1,7.2,-28.1,-20.9,10.56,-27.9], // Joined wall corner
  [-18.1,7.2,-28.1,-17.9,10.56,-27.9], // Joined wall corner
  [-30.1,3.36,-4.1,-29.9,3.6,-3.9], // Joined wall corner
  [-24.1,3.36,-4.1,-23.9,3.6,-3.9], // Joined wall corner
  [-30.1,0,7.9,-29.9,3.6,8.1], // Joined wall corner
  [-24.1,3.36,7.9,-23.9,3.6,8.1], // Joined wall corner
  [-30.1,6.96,-4.1,-29.9,7.2,-3.9], // Joined wall corner
  [-24.1,6.96,-4.1,-23.9,7.2,-3.9], // Joined wall corner
  [-30.1,3.6,7.9,-29.9,7.2,8.1], // Joined wall corner
  [-24.1,6.96,7.9,-23.9,7.2,8.1], // Joined wall corner
  [-30.1,10.56,-4.1,-29.9,10.8,-3.9], // Joined wall corner
  [-24.1,10.56,-4.1,-23.9,10.8,-3.9], // Joined wall corner
  [-30.1,7.2,7.9,-29.9,10.8,8.1], // Joined wall corner
  [-24.1,10.56,7.9,-23.9,10.8,8.1], // Joined wall corner
  [-30.1,10.8,-4.1,-29.9,14.105,-3.9], // Joined wall corner
  [-24.1,10.8,-4.1,-23.9,14.105,-3.9], // Joined wall corner
  [-30.1,10.8,7.9,-29.9,14.105,8.1], // Joined wall corner
  [-24.1,10.8,7.9,-23.9,14.105,8.1], // Joined wall corner
  [29.9,0,-4.1,30.1,3.6,-3.9], // Joined wall corner
  [23.9,0,-4.1,24.1,3.6,-3.9], // Joined wall corner
  [29.9,0,7.9,30.1,3.6,8.1], // Joined wall corner
  [23.9,3.36,7.9,24.1,3.6,8.1], // Joined wall corner
  [29.9,3.6,-4.1,30.1,7.2,-3.9], // Joined wall corner
  [23.9,3.6,-4.1,24.1,7.2,-3.9], // Joined wall corner
  [29.9,3.6,7.9,30.1,7.2,8.1], // Joined wall corner
  [23.9,6.96,7.9,24.1,7.2,8.1], // Joined wall corner
  [29.9,7.2,-4.1,30.1,10.8,-3.9], // Joined wall corner
  [23.9,7.2,-4.1,24.1,10.8,-3.9], // Joined wall corner
  [29.9,7.2,7.9,30.1,10.8,8.1], // Joined wall corner
  [23.9,10.56,7.9,24.1,10.8,8.1], // Joined wall corner
  [29.9,10.8,-4.1,30.1,14.105,-3.9], // Joined wall corner
  [23.9,10.8,-4.1,24.1,14.105,-3.9], // Joined wall corner
  [29.9,10.8,7.9,30.1,14.105,8.1], // Joined wall corner
  [23.9,10.8,7.9,24.1,14.105,8.1], // Joined wall corner
  [-14.14,0,-24.14,-13.86,7.6,-23.86], // Joined wall corner
  [11.86,0,-24.14,12.14,7.6,-23.86], // Joined wall corner
  [-14.14,0,-44.14,-13.86,7.6,-43.86], // Joined wall corner
  [11.86,0,-44.14,12.14,7.6,-43.86], // Joined wall corner
  [-18.1,0,-25.1,-17.9,3.1,-24.9], // Joined wall corner
  [-14.14,0,-25.1,-13.86,3.1,-24.9], // Joined wall corner
  [-18.1,0,-28.1,-17.9,3.1,-27.9], // Joined wall corner
  [-14.14,0,-28.1,-13.86,3.1,-27.9], // Joined wall corner
  [50.145,0.03,-10.055,50.255,2.13,-9.945], // Goal post collision
  [50.1725,0,-10,50.2275,2.1,-8.9], // Goal side net
  [53.745,0.03,-10.055,53.855,2.13,-9.945], // Goal post collision
  [53.7725,0,-10,53.8275,2.1,-8.9], // Goal side net
  [50.2,0,-8.9275,53.8,1.68,-8.8725], // Goal back net
  [50.145,0.03,-38.055,50.255,2.13,-37.945], // Goal post collision
  [50.1725,0,-39.1,50.2275,2.1,-38], // Goal side net
  [53.745,0.03,-38.055,53.855,2.13,-37.945], // Goal post collision
  [53.7725,0,-39.1,53.8275,2.1,-38], // Goal side net
  [50.2,0,-39.1275,53.8,1.68,-39.0725], // Goal back net
  [63.98,0,-10,64.07,0.08,-4], // Sandpit side curb
  [66.43,0,-10,66.52000000000001,0.08,-4], // Sandpit side curb
  [63.98,0,-4.045,66.52000000000001,0.08,-3.955], // Sandpit end curb
  [63.98,0,-10.045,66.52000000000001,0.08,-9.955], // Sandpit end curb
  [38.65,0,-28.55,38.75,1.65,-28.45], // Exercise post collision
  [39.85,0,-28.55,39.95,1.65,-28.45], // Exercise post collision
  [38.65,0,-30.35,38.75,1.95,-30.25], // Exercise post collision
  [39.85,0,-30.35,39.95,1.95,-30.25], // Exercise post collision
  [38.65,0,-32.15,38.75,2.25,-32.05], // Exercise post collision
  [39.85,0,-32.15,39.95,2.25,-32.05], // Exercise post collision
  [67.10499999999999,0,-48.65,67.195,4.5,0.35], // Ball-stop fencing
  [37.5,0,-48.695,67.15,4.5,-48.605], // Ball-stop fencing
  [37.5,0,0.305,67.15,4.5,0.395], // Ball-stop fencing
  [37.455,0,-5,37.545,4.5,0.35], // Ball-stop fencing
  [37.455,0,-48.65,37.545,4.5,-7.5], // Ball-stop fencing
  [38.965,0,-11.82,39.394999999999996,0.47,-11.74], // Sports bench leg
  [38.965,0,-13.26,39.394999999999996,0.47,-13.18], // Sports bench leg
  [38.965,0,-15.32,39.394999999999996,0.47,-15.24], // Sports bench leg
  [38.965,0,-16.76,39.394999999999996,0.47,-16.68], // Sports bench leg
  [38.45,0,-10.35,39.35,0.1,-8.25], // Wash station foundation
  [38.625,0.1,-8.71,39.175,0.71,-8.53], // Wash station masonry support
  [38.625,0.1,-10.07,39.175,0.71,-9.89], // Wash station masonry support
  [38.625,0.68,-9.115,39.135000000000005,0.92,-8.385], // Sculpted wash basin
  [38.625,0.68,-10.215,39.135000000000005,0.92,-9.485], // Sculpted wash basin
  [60,0,6.4,62.28,2.35,6.6], // Equipment store front
  [60,2.35,6.4,62.28,2.8,6.6], // Equipment store front
  [62.28,2.35,6.4,63.72,2.8,6.6], // Equipment store front
  [63.72,0,6.4,66,2.35,6.6], // Equipment store front
  [63.72,2.35,6.4,66,2.8,6.6], // Equipment store front
  [60,0,1.4,66,2.8,1.6], // Equipment store back
  [59.9,0,1.5,60.1,2.8,6.5], // Equipment store side
  [65.9,0,1.5,66.1,2.8,6.5], // Equipment store side
  [59.9,0,6.4,60.1,2.8,6.6], // Joined wall corner
  [65.9,0,6.4,66.1,2.8,6.6], // Joined wall corner
  [59.9,0,1.4,60.1,2.8,1.6], // Joined wall corner
  [65.9,0,1.4,66.1,2.8,1.6], // Joined wall corner
  [-30,-0.26,-4,-24,0,-1.1], // Stair rear landing solid underside
  [-29.425,-0.02,-1.1,-27.475,0.18,-0.79], // Ascending tread solid underside
  [-26.525,1.78,1.69,-24.575,1.98,2], // Return tread solid underside
  [-29.425,0.16,-0.79,-27.475,0.36,-0.48], // Ascending tread solid underside
  [-26.525,1.96,1.38,-24.575,2.16,1.69], // Return tread solid underside
  [-29.425,0.34,-0.48,-27.475,0.54,-0.17], // Ascending tread solid underside
  [-26.525,2.14,1.07,-24.575,2.34,1.38], // Return tread solid underside
  [-29.425,0.52,-0.17,-27.475,0.72,0.14], // Ascending tread solid underside
  [-26.525,2.32,0.76,-24.575,2.52,1.07], // Return tread solid underside
  [-29.425,0.7,0.14,-27.475,0.9,0.45], // Ascending tread solid underside
  [-26.525,2.5,0.45,-24.575,2.7,0.76], // Return tread solid underside
  [-29.425,0.88,0.45,-27.475,1.08,0.76], // Ascending tread solid underside
  [-26.525,2.68,0.14,-24.575,2.88,0.45], // Return tread solid underside
  [-29.425,1.06,0.76,-27.475,1.26,1.07], // Ascending tread solid underside
  [-26.525,2.86,-0.17,-24.575,3.06,0.14], // Return tread solid underside
  [-29.425,1.24,1.07,-27.475,1.44,1.38], // Ascending tread solid underside
  [-26.525,3.04,-0.48,-24.575,3.24,-0.17], // Return tread solid underside
  [-29.425,1.42,1.38,-27.475,1.62,1.69], // Ascending tread solid underside
  [-26.525,3.22,-0.79,-24.575,3.42,-0.48], // Return tread solid underside
  [-29.425,1.6,1.69,-27.475,1.8,2], // Ascending tread solid underside
  [-26.525,3.4,-1.1,-24.575,3.6,-0.79], // Return tread solid underside
  [-29.9,1.56,2,-24.1,1.8,3.8], // Half landing solid underside
  [-30,3.34,-4,-24,3.6,-1.1], // Stair rear landing solid underside
  [-29.425,3.58,-1.1,-27.475,3.78,-0.79], // Ascending tread solid underside
  [-26.525,5.38,1.69,-24.575,5.58,2], // Return tread solid underside
  [-29.425,3.76,-0.79,-27.475,3.96,-0.48], // Ascending tread solid underside
  [-26.525,5.56,1.38,-24.575,5.76,1.69], // Return tread solid underside
  [-29.425,3.94,-0.48,-27.475,4.14,-0.17], // Ascending tread solid underside
  [-26.525,5.74,1.07,-24.575,5.94,1.38], // Return tread solid underside
  [-29.425,4.12,-0.17,-27.475,4.32,0.14], // Ascending tread solid underside
  [-26.525,5.92,0.76,-24.575,6.12,1.07], // Return tread solid underside
  [-29.425,4.3,0.14,-27.475,4.5,0.45], // Ascending tread solid underside
  [-26.525,6.1,0.45,-24.575,6.3,0.76], // Return tread solid underside
  [-29.425,4.48,0.45,-27.475,4.68,0.76], // Ascending tread solid underside
  [-26.525,6.28,0.14,-24.575,6.48,0.45], // Return tread solid underside
  [-29.425,4.66,0.76,-27.475,4.86,1.07], // Ascending tread solid underside
  [-26.525,6.46,-0.17,-24.575,6.66,0.14], // Return tread solid underside
  [-29.425,4.84,1.07,-27.475,5.04,1.38], // Ascending tread solid underside
  [-26.525,6.64,-0.48,-24.575,6.84,-0.17], // Return tread solid underside
  [-29.425,5.02,1.38,-27.475,5.22,1.69], // Ascending tread solid underside
  [-26.525,6.82,-0.79,-24.575,7.02,-0.48], // Return tread solid underside
  [-29.425,5.2,1.69,-27.475,5.4,2], // Ascending tread solid underside
  [-26.525,7,-1.1,-24.575,7.2,-0.79], // Return tread solid underside
  [-29.9,5.16,2,-24.1,5.4,3.8], // Half landing solid underside
  [-30,6.94,-4,-24,7.2,-1.1], // Stair rear landing solid underside
  [-29.425,7.18,-1.1,-27.475,7.38,-0.79], // Ascending tread solid underside
  [-26.525,8.98,1.69,-24.575,9.18,2], // Return tread solid underside
  [-29.425,7.36,-0.79,-27.475,7.56,-0.48], // Ascending tread solid underside
  [-26.525,9.16,1.38,-24.575,9.36,1.69], // Return tread solid underside
  [-29.425,7.54,-0.48,-27.475,7.74,-0.17], // Ascending tread solid underside
  [-26.525,9.34,1.07,-24.575,9.54,1.38], // Return tread solid underside
  [-29.425,7.72,-0.17,-27.475,7.92,0.14], // Ascending tread solid underside
  [-26.525,9.52,0.76,-24.575,9.72,1.07], // Return tread solid underside
  [-29.425,7.9,0.14,-27.475,8.1,0.45], // Ascending tread solid underside
  [-26.525,9.7,0.45,-24.575,9.9,0.76], // Return tread solid underside
  [-29.425,8.08,0.45,-27.475,8.28,0.76], // Ascending tread solid underside
  [-26.525,9.88,0.14,-24.575,10.08,0.45], // Return tread solid underside
  [-29.425,8.26,0.76,-27.475,8.46,1.07], // Ascending tread solid underside
  [-26.525,10.06,-0.17,-24.575,10.26,0.14], // Return tread solid underside
  [-29.425,8.44,1.07,-27.475,8.64,1.38], // Ascending tread solid underside
  [-26.525,10.24,-0.48,-24.575,10.44,-0.17], // Return tread solid underside
  [-29.425,8.62,1.38,-27.475,8.82,1.69], // Ascending tread solid underside
  [-26.525,10.42,-0.79,-24.575,10.62,-0.48], // Return tread solid underside
  [-29.425,8.8,1.69,-27.475,9,2], // Ascending tread solid underside
  [-26.525,10.6,-1.1,-24.575,10.8,-0.79], // Return tread solid underside
  [-29.9,8.76,2,-24.1,9,3.8], // Half landing solid underside
  [-30,10.54,-4,-24,10.8,-1.1], // Stair rear landing solid underside
  [24,-0.26,-4,30,0,-1.1], // Stair rear landing solid underside
  [24.575,-0.02,-1.1,26.525,0.18,-0.79], // Ascending tread solid underside
  [27.475,1.78,1.69,29.425,1.98,2], // Return tread solid underside
  [24.575,0.16,-0.79,26.525,0.36,-0.48], // Ascending tread solid underside
  [27.475,1.96,1.38,29.425,2.16,1.69], // Return tread solid underside
  [24.575,0.34,-0.48,26.525,0.54,-0.17], // Ascending tread solid underside
  [27.475,2.14,1.07,29.425,2.34,1.38], // Return tread solid underside
  [24.575,0.52,-0.17,26.525,0.72,0.14], // Ascending tread solid underside
  [27.475,2.32,0.76,29.425,2.52,1.07], // Return tread solid underside
  [24.575,0.7,0.14,26.525,0.9,0.45], // Ascending tread solid underside
  [27.475,2.5,0.45,29.425,2.7,0.76], // Return tread solid underside
  [24.575,0.88,0.45,26.525,1.08,0.76], // Ascending tread solid underside
  [27.475,2.68,0.14,29.425,2.88,0.45], // Return tread solid underside
  [24.575,1.06,0.76,26.525,1.26,1.07], // Ascending tread solid underside
  [27.475,2.86,-0.17,29.425,3.06,0.14], // Return tread solid underside
  [24.575,1.24,1.07,26.525,1.44,1.38], // Ascending tread solid underside
  [27.475,3.04,-0.48,29.425,3.24,-0.17], // Return tread solid underside
  [24.575,1.42,1.38,26.525,1.62,1.69], // Ascending tread solid underside
  [27.475,3.22,-0.79,29.425,3.42,-0.48], // Return tread solid underside
  [24.575,1.6,1.69,26.525,1.8,2], // Ascending tread solid underside
  [27.475,3.4,-1.1,29.425,3.6,-0.79], // Return tread solid underside
  [24.1,1.56,2,29.9,1.8,3.8], // Half landing solid underside
  [24,3.34,-4,30,3.6,-1.1], // Stair rear landing solid underside
  [24.575,3.58,-1.1,26.525,3.78,-0.79], // Ascending tread solid underside
  [27.475,5.38,1.69,29.425,5.58,2], // Return tread solid underside
  [24.575,3.76,-0.79,26.525,3.96,-0.48], // Ascending tread solid underside
  [27.475,5.56,1.38,29.425,5.76,1.69], // Return tread solid underside
  [24.575,3.94,-0.48,26.525,4.14,-0.17], // Ascending tread solid underside
  [27.475,5.74,1.07,29.425,5.94,1.38], // Return tread solid underside
  [24.575,4.12,-0.17,26.525,4.32,0.14], // Ascending tread solid underside
  [27.475,5.92,0.76,29.425,6.12,1.07], // Return tread solid underside
  [24.575,4.3,0.14,26.525,4.5,0.45], // Ascending tread solid underside
  [27.475,6.1,0.45,29.425,6.3,0.76], // Return tread solid underside
  [24.575,4.48,0.45,26.525,4.68,0.76], // Ascending tread solid underside
  [27.475,6.28,0.14,29.425,6.48,0.45], // Return tread solid underside
  [24.575,4.66,0.76,26.525,4.86,1.07], // Ascending tread solid underside
  [27.475,6.46,-0.17,29.425,6.66,0.14], // Return tread solid underside
  [24.575,4.84,1.07,26.525,5.04,1.38], // Ascending tread solid underside
  [27.475,6.64,-0.48,29.425,6.84,-0.17], // Return tread solid underside
  [24.575,5.02,1.38,26.525,5.22,1.69], // Ascending tread solid underside
  [27.475,6.82,-0.79,29.425,7.02,-0.48], // Return tread solid underside
  [24.575,5.2,1.69,26.525,5.4,2], // Ascending tread solid underside
  [27.475,7,-1.1,29.425,7.2,-0.79], // Return tread solid underside
  [24.1,5.16,2,29.9,5.4,3.8], // Half landing solid underside
  [24,6.94,-4,30,7.2,-1.1], // Stair rear landing solid underside
  [24.575,7.18,-1.1,26.525,7.38,-0.79], // Ascending tread solid underside
  [27.475,8.98,1.69,29.425,9.18,2], // Return tread solid underside
  [24.575,7.36,-0.79,26.525,7.56,-0.48], // Ascending tread solid underside
  [27.475,9.16,1.38,29.425,9.36,1.69], // Return tread solid underside
  [24.575,7.54,-0.48,26.525,7.74,-0.17], // Ascending tread solid underside
  [27.475,9.34,1.07,29.425,9.54,1.38], // Return tread solid underside
  [24.575,7.72,-0.17,26.525,7.92,0.14], // Ascending tread solid underside
  [27.475,9.52,0.76,29.425,9.72,1.07], // Return tread solid underside
  [24.575,7.9,0.14,26.525,8.1,0.45], // Ascending tread solid underside
  [27.475,9.7,0.45,29.425,9.9,0.76], // Return tread solid underside
  [24.575,8.08,0.45,26.525,8.28,0.76], // Ascending tread solid underside
  [27.475,9.88,0.14,29.425,10.08,0.45], // Return tread solid underside
  [24.575,8.26,0.76,26.525,8.46,1.07], // Ascending tread solid underside
  [27.475,10.06,-0.17,29.425,10.26,0.14], // Return tread solid underside
  [24.575,8.44,1.07,26.525,8.64,1.38], // Ascending tread solid underside
  [27.475,10.24,-0.48,29.425,10.44,-0.17], // Return tread solid underside
  [24.575,8.62,1.38,26.525,8.82,1.69], // Ascending tread solid underside
  [27.475,10.42,-0.79,29.425,10.62,-0.48], // Return tread solid underside
  [24.575,8.8,1.69,26.525,9,2], // Ascending tread solid underside
  [27.475,10.6,-1.1,29.425,10.8,-0.79], // Return tread solid underside
  [24.1,8.76,2,29.9,9,3.8], // Half landing solid underside
  [24,10.54,-4,30,10.8,-1.1], // Stair rear landing solid underside
  [-8.0600004196167,0.4399999976158142,-14,-7.519999980926514,0.5199999809265137,-12], // Outdoor bench wooden seat
  [2.940000057220459,0.4399999976158142,-14,3.4800000190734863,0.5199999809265137,-12], // Outdoor bench wooden seat
  [38.947500228881836,0.4375,-13.5,39.41250038146973,0.5024999976158142,-11.5], // Outdoor bench wooden seat
  [38.947500228881836,0.4375,-17,39.41250038146973,0.5024999976158142,-15], // Outdoor bench wooden seat
  [-28.645,0.59,-21.295,-28.395,0.85,-21.113], // Toilet paper holder
  [-29.395,0,-20.475,-29.245,0.63,-20.325000000000003], // Toilet brush holder
  [-28.645,0.59,-22.465000000000003,-28.395,0.85,-22.283], // Toilet paper holder
  [-29.395,0,-21.645000000000003,-29.245,0.63,-21.495000000000005], // Toilet brush holder
  [-28.645,0.59,-23.634999999999998,-28.395,0.85,-23.452999999999996], // Toilet paper holder
  [-29.395,0,-22.814999999999998,-29.245,0.63,-22.665], // Toilet brush holder
  [-28.645,0.59,-25.295,-28.395,0.85,-25.113], // Toilet paper holder
  [-29.395,0,-24.475,-29.245,0.63,-24.325000000000003], // Toilet brush holder
  [-28.645,0.59,-26.465000000000003,-28.395,0.85,-26.283], // Toilet paper holder
  [-29.395,0,-25.645000000000003,-29.245,0.63,-25.495000000000005], // Toilet brush holder
  [-28.645,0.59,-27.634999999999998,-28.395,0.85,-27.452999999999996], // Toilet paper holder
  [-29.395,0,-26.814999999999998,-29.245,0.63,-26.665], // Toilet brush holder
  [-28.645,4.19,-21.295,-28.395,4.45,-21.113], // Toilet paper holder
  [-29.395,3.6,-20.475,-29.245,4.23,-20.325000000000003], // Toilet brush holder
  [-28.645,4.19,-22.465000000000003,-28.395,4.45,-22.283], // Toilet paper holder
  [-29.395,3.6,-21.645000000000003,-29.245,4.23,-21.495000000000005], // Toilet brush holder
  [-28.645,4.19,-23.634999999999998,-28.395,4.45,-23.452999999999996], // Toilet paper holder
  [-29.395,3.6,-22.814999999999998,-29.245,4.23,-22.665], // Toilet brush holder
  [-28.645,4.19,-25.295,-28.395,4.45,-25.113], // Toilet paper holder
  [-29.395,3.6,-24.475,-29.245,4.23,-24.325000000000003], // Toilet brush holder
  [-28.645,4.19,-26.465000000000003,-28.395,4.45,-26.283], // Toilet paper holder
  [-29.395,3.6,-25.645000000000003,-29.245,4.23,-25.495000000000005], // Toilet brush holder
  [-28.645,4.19,-27.634999999999998,-28.395,4.45,-27.452999999999996], // Toilet paper holder
  [-29.395,3.6,-26.814999999999998,-29.245,4.23,-26.665], // Toilet brush holder
  [-28.645,7.79,-21.295,-28.395,8.05,-21.113], // Toilet paper holder
  [-29.395,7.2,-20.475,-29.245,7.830000000000001,-20.325000000000003], // Toilet brush holder
  [-28.645,7.79,-22.465000000000003,-28.395,8.05,-22.283], // Toilet paper holder
  [-29.395,7.2,-21.645000000000003,-29.245,7.830000000000001,-21.495000000000005], // Toilet brush holder
  [-28.645,7.79,-23.634999999999998,-28.395,8.05,-23.452999999999996], // Toilet paper holder
  [-29.395,7.2,-22.814999999999998,-29.245,7.830000000000001,-22.665], // Toilet brush holder
  [-28.645,7.79,-25.295,-28.395,8.05,-25.113], // Toilet paper holder
  [-29.395,7.2,-24.475,-29.245,7.830000000000001,-24.325000000000003], // Toilet brush holder
  [-28.645,7.79,-26.465000000000003,-28.395,8.05,-26.283], // Toilet paper holder
  [-29.395,7.2,-25.645000000000003,-29.245,7.830000000000001,-25.495000000000005], // Toilet brush holder
  [-28.645,7.79,-27.634999999999998,-28.395,8.05,-27.452999999999996], // Toilet paper holder
  [-29.395,7.2,-26.814999999999998,-29.245,7.830000000000001,-26.665], // Toilet brush holder
  [-23.44,0.9750000000000001,7.64,-16.56,1.0350000000000001,8.36], // Wide window sill
  [-21.84,1.175,-1.3599999999999999,-18.16,1.235,-0.895], // Wide window sill
  [-15.44,0.9750000000000001,7.64,-8.56,1.0350000000000001,8.36], // Wide window sill
  [-13.84,1.175,-1.3599999999999999,-10.16,1.235,-0.895], // Wide window sill
  [-15.49,1.0250000000000001,-4.36,-8.51,1.0850000000000002,-3.64], // Wide window sill
  [-7.49,1.0250000000000001,-4.36,-0.51,1.0850000000000002,-3.64], // Wide window sill
  [0.56,0.9750000000000001,7.64,7.4399999999999995,1.0350000000000001,8.36], // Wide window sill
  [2.16,1.175,-1.3599999999999999,5.84,1.235,-0.895], // Wide window sill
  [8.56,0.9750000000000001,7.64,15.44,1.0350000000000001,8.36], // Wide window sill
  [10.16,1.175,-1.3599999999999999,13.84,1.235,-0.895], // Wide window sill
  [8.51,1.0250000000000001,-4.36,15.49,1.0850000000000002,-3.64], // Wide window sill
  [16.56,0.9750000000000001,7.64,23.44,1.0350000000000001,8.36], // Wide window sill
  [18.16,1.175,-1.3599999999999999,21.84,1.235,-0.895], // Wide window sill
  [16.51,1.0250000000000001,-4.36,23.49,1.0850000000000002,-3.64], // Wide window sill
  [-23.44,4.575,7.64,-16.56,4.635000000000001,8.36], // Wide window sill
  [-21.84,4.7749999999999995,-1.3599999999999999,-18.16,4.835,-0.895], // Wide window sill
  [-15.44,4.575,7.64,-8.56,4.635000000000001,8.36], // Wide window sill
  [-13.84,4.7749999999999995,-1.3599999999999999,-10.16,4.835,-0.895], // Wide window sill
  [-15.49,4.625,-4.36,-8.51,4.6850000000000005,-3.64], // Wide window sill
  [-7.4399999999999995,4.575,7.64,-0.56,4.635000000000001,8.36], // Wide window sill
  [-5.84,4.7749999999999995,-1.3599999999999999,-2.16,4.835,-0.895], // Wide window sill
  [-7.49,4.625,-4.36,-0.51,4.6850000000000005,-3.64], // Wide window sill
  [0.56,4.575,7.64,7.4399999999999995,4.635000000000001,8.36], // Wide window sill
  [2.16,4.7749999999999995,-1.3599999999999999,5.84,4.835,-0.895], // Wide window sill
  [0.51,4.625,-4.36,7.49,4.6850000000000005,-3.64], // Wide window sill
  [8.56,4.575,7.64,15.44,4.635000000000001,8.36], // Wide window sill
  [10.16,4.7749999999999995,-1.3599999999999999,13.84,4.835,-0.895], // Wide window sill
  [8.51,4.625,-4.36,15.49,4.6850000000000005,-3.64], // Wide window sill
  [16.56,4.575,7.64,23.44,4.635000000000001,8.36], // Wide window sill
  [18.16,4.7749999999999995,-1.3599999999999999,21.84,4.835,-0.895], // Wide window sill
  [16.51,4.625,-4.36,23.49,4.6850000000000005,-3.64], // Wide window sill
  [-23.44,8.175,7.64,-16.56,8.235,8.36], // Wide window sill
  [-21.84,8.375,-1.3599999999999999,-18.16,8.434999999999999,-0.895], // Wide window sill
  [-15.44,8.175,7.64,-8.56,8.235,8.36], // Wide window sill
  [-13.84,8.375,-1.3599999999999999,-10.16,8.434999999999999,-0.895], // Wide window sill
  [-15.49,8.225000000000001,-4.36,-8.51,8.285,-3.64], // Wide window sill
  [-7.4399999999999995,8.175,7.64,-0.56,8.235,8.36], // Wide window sill
  [-5.84,8.375,-1.3599999999999999,-2.16,8.434999999999999,-0.895], // Wide window sill
  [-7.49,8.225000000000001,-4.36,-0.51,8.285,-3.64], // Wide window sill
  [0.56,8.175,7.64,7.4399999999999995,8.235,8.36], // Wide window sill
  [2.16,8.375,-1.3599999999999999,5.84,8.434999999999999,-0.895], // Wide window sill
  [0.51,8.225000000000001,-4.36,7.49,8.285,-3.64], // Wide window sill
  [8.56,8.175,7.64,15.44,8.235,8.36], // Wide window sill
  [10.16,8.375,-1.3599999999999999,13.84,8.434999999999999,-0.895], // Wide window sill
  [8.51,8.225000000000001,-4.36,15.49,8.285,-3.64], // Wide window sill
  [16.56,8.175,7.64,23.44,8.235,8.36], // Wide window sill
  [18.16,8.375,-1.3599999999999999,21.84,8.434999999999999,-0.895], // Wide window sill
  [16.51,8.225000000000001,-4.36,23.49,8.285,-3.64], // Wide window sill
  [-30.36,0.9750000000000001,-11.59,-29.64,1.0350000000000001,-4.41], // Wide window sill
  [-21.105,1.175,-11.54,-20.64,1.235,-6.3100000000000005], // Wide window sill
  [-18.36,1.0250000000000001,-11.49,-17.64,1.0850000000000002,-4.51], // Wide window sill
  [-30.36,0.9750000000000001,-19.59,-29.64,1.0350000000000001,-12.41], // Wide window sill
  [-21.105,1.175,-19.54,-20.64,1.235,-14.31], // Wide window sill
  [-18.36,1.0250000000000001,-19.49,-17.64,1.0850000000000002,-12.51], // Wide window sill
  [-30.36,1.225,-23.59,-29.64,1.2850000000000001,-20.41], // Wide window sill
  [-30.36,1.225,-27.59,-29.64,1.2850000000000001,-24.41], // Wide window sill
  [-20.69,1.0250000000000001,-28.36,-18.51,1.0850000000000002,-27.64], // Wide window sill
  [-30.36,4.575,-11.59,-29.64,4.635000000000001,-4.41], // Wide window sill
  [-21.105,4.7749999999999995,-11.54,-20.64,4.835,-6.3100000000000005], // Wide window sill
  [-18.36,4.625,-11.49,-17.64,4.6850000000000005,-4.51], // Wide window sill
  [-30.36,4.575,-19.59,-29.64,4.635000000000001,-12.41], // Wide window sill
  [-21.105,4.7749999999999995,-19.54,-20.64,4.835,-14.31], // Wide window sill
  [-18.36,4.625,-19.49,-17.64,4.6850000000000005,-12.51], // Wide window sill
  [-30.36,4.825,-23.59,-29.64,4.885000000000001,-20.41], // Wide window sill
  [-30.36,4.825,-27.59,-29.64,4.885000000000001,-24.41], // Wide window sill
  [-18.36,4.625,-27.49,-17.64,4.6850000000000005,-20.51], // Wide window sill
  [-20.69,4.625,-28.36,-18.51,4.6850000000000005,-27.64], // Wide window sill
  [-30.36,8.175,-11.59,-29.64,8.235,-4.41], // Wide window sill
  [-21.105,8.375,-11.54,-20.64,8.434999999999999,-6.3100000000000005], // Wide window sill
  [-18.36,8.225000000000001,-11.49,-17.64,8.285,-4.51], // Wide window sill
  [-30.36,8.175,-19.59,-29.64,8.235,-12.41], // Wide window sill
  [-21.105,8.375,-19.54,-20.64,8.434999999999999,-14.31], // Wide window sill
  [-18.36,8.225000000000001,-19.49,-17.64,8.285,-12.51], // Wide window sill
  [-30.36,8.425,-23.59,-29.64,8.485,-20.41], // Wide window sill
  [-30.36,8.425,-27.59,-29.64,8.485,-24.41], // Wide window sill
  [-18.36,8.225000000000001,-27.49,-17.64,8.285,-20.51], // Wide window sill
  [-20.69,8.225000000000001,-28.36,-18.51,8.285,-27.64], // Wide window sill
  [-30.36,0.925,0.21,-29.64,0.985,3.69], // Wide window sill
  [-29.49,1.0250000000000001,7.64,-24.51,1.0850000000000002,8.36], // Wide window sill
  [-30.36,4.5249999999999995,0.21,-29.64,4.585,3.69], // Wide window sill
  [-29.49,4.625,7.64,-24.51,4.6850000000000005,8.36], // Wide window sill
  [-30.36,8.125,0.21,-29.64,8.184999999999999,3.69], // Wide window sill
  [-29.49,8.225000000000001,7.64,-24.51,8.285,8.36], // Wide window sill
  [-30.36,11.725000000000001,0.21,-29.64,11.785,3.69], // Wide window sill
  [-29.49,11.825000000000001,7.64,-24.51,11.885,8.36], // Wide window sill
  [29.64,0.925,0.21,30.36,0.985,3.69], // Wide window sill
  [24.51,1.0250000000000001,7.64,29.49,1.0850000000000002,8.36], // Wide window sill
  [29.64,4.5249999999999995,0.21,30.36,4.585,3.69], // Wide window sill
  [24.51,4.625,7.64,29.49,4.6850000000000005,8.36], // Wide window sill
  [29.64,8.125,0.21,30.36,8.184999999999999,3.69], // Wide window sill
  [24.51,8.225000000000001,7.64,29.49,8.285,8.36], // Wide window sill
  [29.64,11.725000000000001,0.21,30.36,11.785,3.69], // Wide window sill
  [24.51,11.825000000000001,7.64,29.49,11.885,8.36], // Wide window sill
  [-17.89,1.0250000000000001,-25.36,-14.11,1.0850000000000002,-24.64], // Wide window sill
  [-17.89,1.0250000000000001,-28.36,-14.11,1.0850000000000002,-27.64], // Wide window sill
  [-23.400000000000002,1.0250000000000001,7.925,-16.599999999999998,1.075,8.075000000000001], // Window horizontal frame
  [-23.400000000000002,2.875,7.925,-16.599999999999998,2.925,8.075000000000001], // Window horizontal frame
  [-23.400000000000002,2.455,7.925,-16.599999999999998,2.505,8.075000000000001], // Window horizontal frame
  [-16.674999999999997,1.0750000000000002,7.925000000000001,-16.625,2.875,8.075000000000001], // Window jamb
  [-18.90833333333333,1.0750000000000002,7.925,-18.858333333333334,2.875,8.075], // Window jamb
  [-21.141666666666666,1.0750000000000002,7.925,-21.09166666666667,2.875,8.075], // Window jamb
  [-23.375,1.0750000000000002,7.925,-23.325000000000003,2.875,8.075], // Window jamb
  [-18.855333333333334,2.508,7.98,-16.677999999999997,2.872,8.02], // Fixed window transom
  [-18.855333333333334,1.081,8.031,-17.747666666666667,2.449,8.065], // Fixed window sash
  [-21.08866666666667,2.508,7.9799999999999995,-18.91133333333333,2.872,8.02], // Fixed window transom
  [-21.08866666666667,1.081,8.031,-19.981,2.449,8.065], // Fixed window sash
  [-23.322000000000003,2.508,7.9799999999999995,-21.144666666666666,2.872,8.02], // Fixed window transom
  [-23.322000000000003,1.081,8.030999999999999,-22.214333333333336,2.449,8.065], // Fixed window sash
  [-21.8,1.225,-1.075,-18.2,1.275,-0.925], // Window horizontal frame
  [-21.8,2.875,-1.075,-18.2,2.925,-0.925], // Window horizontal frame
  [-21.8,2.455,-1.075,-18.2,2.505,-0.925], // Window horizontal frame
  [-21.775,1.275,-1.075,-21.725,2.875,-0.925], // Window jamb
  [-20.025,1.275,-1.075,-19.975,2.875,-0.925], // Window jamb
  [-18.275,1.275,-1.075,-18.225,2.875,-0.925], // Window jamb
  [-21.722,2.508,-1.02,-20.028,2.872,-0.98], // Fixed window transom
  [-20.894,1.2810000000000001,-1.065,-20.028,2.449,-1.031], // Fixed window sash
  [-19.972,2.508,-1.02,-18.278,2.872,-0.98], // Fixed window transom
  [-19.144,1.2810000000000001,-1.065,-18.278,2.449,-1.031], // Fixed window sash
  [-15.399999999999999,1.0250000000000001,7.925,-8.600000000000001,1.075,8.075000000000001], // Window horizontal frame
  [-15.399999999999999,2.875,7.925,-8.600000000000001,2.925,8.075000000000001], // Window horizontal frame
  [-15.399999999999999,2.455,7.925,-8.600000000000001,2.505,8.075000000000001], // Window horizontal frame
  [-8.675,1.0750000000000002,7.925000000000001,-8.625,2.875,8.075000000000001], // Window jamb
  [-10.908333333333333,1.0750000000000002,7.925,-10.858333333333334,2.875,8.075], // Window jamb
  [-13.141666666666666,1.0750000000000002,7.925,-13.091666666666667,2.875,8.075], // Window jamb
  [-15.375,1.0750000000000002,7.925,-15.325,2.875,8.075], // Window jamb
  [-10.855333333333332,2.508,7.98,-8.678,2.872,8.02], // Fixed window transom
  [-10.855333333333332,1.081,8.031,-9.747666666666667,2.449,8.065], // Fixed window sash
  [-13.088666666666667,2.508,7.9799999999999995,-10.911333333333333,2.872,8.02], // Fixed window transom
  [-13.088666666666667,1.081,8.031,-11.981,2.449,8.065], // Fixed window sash
  [-15.322,2.508,7.9799999999999995,-13.144666666666666,2.872,8.02], // Fixed window transom
  [-15.322,1.081,8.030999999999999,-14.214333333333332,2.449,8.065], // Fixed window sash
  [-13.8,1.225,-1.075,-10.2,1.275,-0.925], // Window horizontal frame
  [-13.8,2.875,-1.075,-10.2,2.925,-0.925], // Window horizontal frame
  [-13.8,2.455,-1.075,-10.2,2.505,-0.925], // Window horizontal frame
  [-13.775,1.275,-1.075,-13.725,2.875,-0.925], // Window jamb
  [-12.025,1.275,-1.075,-11.975,2.875,-0.925], // Window jamb
  [-10.275,1.275,-1.075,-10.225,2.875,-0.925], // Window jamb
  [-13.722,2.508,-1.02,-12.028,2.872,-0.98], // Fixed window transom
  [-12.894,1.2810000000000001,-1.065,-12.028,2.449,-1.031], // Fixed window sash
  [-11.972,2.508,-1.02,-10.278,2.872,-0.98], // Fixed window transom
  [-11.144,1.2810000000000001,-1.065,-10.278,2.449,-1.031], // Fixed window sash
  [-15.45,1.0750000000000002,-4.075,-8.55,1.125,-3.925], // Window horizontal frame
  [-15.45,2.875,-4.075,-8.55,2.925,-3.925], // Window horizontal frame
  [-15.45,2.455,-4.075,-8.55,2.505,-3.925], // Window horizontal frame
  [-15.425,1.125,-4.075,-15.375,2.875,-3.925], // Window jamb
  [-13.158333333333333,1.125,-4.075,-13.108333333333334,2.875,-3.925], // Window jamb
  [-10.891666666666666,1.125,-4.075,-10.841666666666667,2.875,-3.925], // Window jamb
  [-8.625,1.125,-4.075,-8.575,2.875,-3.925], // Window jamb
  [-15.372,2.508,-4.02,-13.161333333333333,2.872,-3.98], // Fixed window transom
  [-14.285666666666668,1.1310000000000002,-4.065,-13.161333333333333,2.449,-4.031], // Fixed window sash
  [-13.105333333333334,2.508,-4.02,-10.894666666666666,2.872,-3.98], // Fixed window transom
  [-12.019,1.1310000000000002,-4.065,-10.894666666666666,2.449,-4.031], // Fixed window sash
  [-10.838666666666667,2.508,-4.02,-8.628,2.872,-3.98], // Fixed window transom
  [-9.752333333333333,1.1310000000000002,-4.065,-8.627999999999998,2.449,-4.031], // Fixed window sash
  [-7.45,1.0750000000000002,-4.075,-0.5499999999999998,1.125,-3.925], // Window horizontal frame
  [-7.45,2.875,-4.075,-0.5499999999999998,2.925,-3.925], // Window horizontal frame
  [-7.45,2.455,-4.075,-0.5499999999999998,2.505,-3.925], // Window horizontal frame
  [-7.425000000000001,1.125,-4.075,-7.375,2.875,-3.925], // Window jamb
  [-5.158333333333333,1.125,-4.075,-5.108333333333333,2.875,-3.925], // Window jamb
  [-2.891666666666666,1.125,-4.075,-2.8416666666666663,2.875,-3.925], // Window jamb
  [-0.6249999999999996,1.125,-4.075,-0.5749999999999997,2.875,-3.925], // Window jamb
  [-7.372,2.508,-4.02,-5.161333333333333,2.872,-3.98], // Fixed window transom
  [-6.285666666666667,1.1310000000000002,-4.065,-5.161333333333333,2.449,-4.031], // Fixed window sash
  [-5.105333333333333,2.508,-4.02,-2.8946666666666667,2.872,-3.98], // Fixed window transom
  [-4.019,1.1310000000000002,-4.065,-2.8946666666666667,2.449,-4.031], // Fixed window sash
  [-2.838666666666666,2.508,-4.02,-0.6279999999999992,2.872,-3.98], // Fixed window transom
  [-1.7523333333333322,1.1310000000000002,-4.065,-0.6279999999999988,2.449,-4.031], // Fixed window sash
  [0.6000000000000005,1.0250000000000001,7.925,7.3999999999999995,1.075,8.075000000000001], // Window horizontal frame
  [0.6000000000000005,2.875,7.925,7.3999999999999995,2.925,8.075000000000001], // Window horizontal frame
  [0.6000000000000005,2.455,7.925,7.3999999999999995,2.505,8.075000000000001], // Window horizontal frame
  [7.324999999999999,1.0750000000000002,7.925000000000001,7.375,2.875,8.075000000000001], // Window jamb
  [5.091666666666667,1.0750000000000002,7.925,5.141666666666667,2.875,8.075], // Window jamb
  [2.858333333333334,1.0750000000000002,7.925,2.9083333333333337,2.875,8.075], // Window jamb
  [0.6250000000000004,1.0750000000000002,7.925,0.6750000000000003,2.875,8.075], // Window jamb
  [5.144666666666667,2.508,7.98,7.322,2.872,8.02], // Fixed window transom
  [5.144666666666667,1.081,8.031,6.2523333333333335,2.449,8.065], // Fixed window sash
  [2.9113333333333333,2.508,7.9799999999999995,5.088666666666667,2.872,8.02], // Fixed window transom
  [2.9113333333333333,1.081,8.031,4.019,2.449,8.065], // Fixed window sash
  [0.6780000000000008,2.508,7.9799999999999995,2.855333333333334,2.872,8.02], // Fixed window transom
  [0.6780000000000008,1.081,8.030999999999999,1.7856666666666676,2.449,8.065], // Fixed window sash
  [2.2,1.225,-1.075,5.8,1.275,-0.925], // Window horizontal frame
  [2.2,2.875,-1.075,5.8,2.925,-0.925], // Window horizontal frame
  [2.2,2.455,-1.075,5.8,2.505,-0.925], // Window horizontal frame
  [2.225,1.275,-1.075,2.275,2.875,-0.925], // Window jamb
  [3.975,1.275,-1.075,4.025,2.875,-0.925], // Window jamb
  [5.725,1.275,-1.075,5.775,2.875,-0.925], // Window jamb
  [2.278,2.508,-1.02,3.972,2.872,-0.98], // Fixed window transom
  [3.106,1.2810000000000001,-1.065,3.972,2.449,-1.031], // Fixed window sash
  [4.0280000000000005,2.508,-1.02,5.7219999999999995,2.872,-0.98], // Fixed window transom
  [4.856,1.2810000000000001,-1.065,5.7219999999999995,2.449,-1.031], // Fixed window sash
  [8.600000000000001,1.0250000000000001,7.925,15.399999999999999,1.075,8.075000000000001], // Window horizontal frame
  [8.600000000000001,2.875,7.925,15.399999999999999,2.925,8.075000000000001], // Window horizontal frame
  [8.600000000000001,2.455,7.925,15.399999999999999,2.505,8.075000000000001], // Window horizontal frame
  [15.325,1.0750000000000002,7.925000000000001,15.375,2.875,8.075000000000001], // Window jamb
  [13.091666666666667,1.0750000000000002,7.925,13.141666666666666,2.875,8.075], // Window jamb
  [10.858333333333334,1.0750000000000002,7.925,10.908333333333333,2.875,8.075], // Window jamb
  [8.625,1.0750000000000002,7.925,8.675,2.875,8.075], // Window jamb
  [13.144666666666668,2.508,7.98,15.322,2.872,8.02], // Fixed window transom
  [13.144666666666668,1.081,8.031,14.252333333333333,2.449,8.065], // Fixed window sash
  [10.911333333333333,2.508,7.9799999999999995,13.088666666666667,2.872,8.02], // Fixed window transom
  [10.911333333333333,1.081,8.031,12.019,2.449,8.065], // Fixed window sash
  [8.678,2.508,7.9799999999999995,10.855333333333334,2.872,8.02], // Fixed window transom
  [8.678,1.081,8.030999999999999,9.785666666666668,2.449,8.065], // Fixed window sash
  [10.2,1.225,-1.075,13.8,1.275,-0.925], // Window horizontal frame
  [10.2,2.875,-1.075,13.8,2.925,-0.925], // Window horizontal frame
  [10.2,2.455,-1.075,13.8,2.505,-0.925], // Window horizontal frame
  [10.225,1.275,-1.075,10.275,2.875,-0.925], // Window jamb
  [11.975,1.275,-1.075,12.025,2.875,-0.925], // Window jamb
  [13.725,1.275,-1.075,13.775,2.875,-0.925], // Window jamb
  [10.278,2.508,-1.02,11.972,2.872,-0.98], // Fixed window transom
  [11.106,1.2810000000000001,-1.065,11.972,2.449,-1.031], // Fixed window sash
  [12.028,2.508,-1.02,13.722,2.872,-0.98], // Fixed window transom
  [12.856,1.2810000000000001,-1.065,13.722,2.449,-1.031], // Fixed window sash
  [8.55,1.0750000000000002,-4.075,15.45,1.125,-3.925], // Window horizontal frame
  [8.55,2.875,-4.075,15.45,2.925,-3.925], // Window horizontal frame
  [8.55,2.455,-4.075,15.45,2.505,-3.925], // Window horizontal frame
  [8.575,1.125,-4.075,8.625,2.875,-3.925], // Window jamb
  [10.841666666666667,1.125,-4.075,10.891666666666666,2.875,-3.925], // Window jamb
  [13.108333333333334,1.125,-4.075,13.158333333333333,2.875,-3.925], // Window jamb
  [15.375,1.125,-4.075,15.425,2.875,-3.925], // Window jamb
  [8.628,2.508,-4.02,10.838666666666667,2.872,-3.98], // Fixed window transom
  [9.714333333333332,1.1310000000000002,-4.065,10.838666666666667,2.449,-4.031], // Fixed window sash
  [10.894666666666666,2.508,-4.02,13.105333333333334,2.872,-3.98], // Fixed window transom
  [11.981,1.1310000000000002,-4.065,13.105333333333334,2.449,-4.031], // Fixed window sash
  [13.161333333333333,2.508,-4.02,15.372,2.872,-3.98], // Fixed window transom
  [14.247666666666667,1.1310000000000002,-4.065,15.372000000000002,2.449,-4.031], // Fixed window sash
  [16.599999999999998,1.0250000000000001,7.925,23.400000000000002,1.075,8.075000000000001], // Window horizontal frame
  [16.599999999999998,2.875,7.925,23.400000000000002,2.925,8.075000000000001], // Window horizontal frame
  [16.599999999999998,2.455,7.925,23.400000000000002,2.505,8.075000000000001], // Window horizontal frame
  [23.325000000000003,1.0750000000000002,7.925000000000001,23.375,2.875,8.075000000000001], // Window jamb
  [21.09166666666667,1.0750000000000002,7.925,21.141666666666666,2.875,8.075], // Window jamb
  [18.858333333333334,1.0750000000000002,7.925,18.90833333333333,2.875,8.075], // Window jamb
  [16.625,1.0750000000000002,7.925,16.674999999999997,2.875,8.075], // Window jamb
  [21.144666666666666,2.508,7.98,23.322000000000003,2.872,8.02], // Fixed window transom
  [21.144666666666666,1.081,8.031,22.252333333333333,2.449,8.065], // Fixed window sash
  [18.91133333333333,2.508,7.9799999999999995,21.08866666666667,2.872,8.02], // Fixed window transom
  [18.91133333333333,1.081,8.031,20.019,2.449,8.065], // Fixed window sash
  [16.677999999999997,2.508,7.9799999999999995,18.855333333333334,2.872,8.02], // Fixed window transom
  [16.677999999999997,1.081,8.030999999999999,17.785666666666664,2.449,8.065], // Fixed window sash
  [18.2,1.225,-1.075,21.8,1.275,-0.925], // Window horizontal frame
  [18.2,2.875,-1.075,21.8,2.925,-0.925], // Window horizontal frame
  [18.2,2.455,-1.075,21.8,2.505,-0.925], // Window horizontal frame
  [18.225,1.275,-1.075,18.275,2.875,-0.925], // Window jamb
  [19.975,1.275,-1.075,20.025,2.875,-0.925], // Window jamb
  [21.725,1.275,-1.075,21.775,2.875,-0.925], // Window jamb
  [18.278,2.508,-1.02,19.972,2.872,-0.98], // Fixed window transom
  [19.106,1.2810000000000001,-1.065,19.972,2.449,-1.031], // Fixed window sash
  [20.028,2.508,-1.02,21.722,2.872,-0.98], // Fixed window transom
  [20.856,1.2810000000000001,-1.065,21.722,2.449,-1.031], // Fixed window sash
  [16.55,1.0750000000000002,-4.075,23.45,1.125,-3.925], // Window horizontal frame
  [16.55,2.875,-4.075,23.45,2.925,-3.925], // Window horizontal frame
  [16.55,2.455,-4.075,23.45,2.505,-3.925], // Window horizontal frame
  [16.575000000000003,1.125,-4.075,16.625,2.875,-3.925], // Window jamb
  [18.84166666666667,1.125,-4.075,18.891666666666666,2.875,-3.925], // Window jamb
  [21.108333333333334,1.125,-4.075,21.15833333333333,2.875,-3.925], // Window jamb
  [23.375,1.125,-4.075,23.424999999999997,2.875,-3.925], // Window jamb
  [16.628,2.508,-4.02,18.83866666666667,2.872,-3.98], // Fixed window transom
  [17.714333333333336,1.1310000000000002,-4.065,18.83866666666667,2.449,-4.031], // Fixed window sash
  [18.894666666666666,2.508,-4.02,21.105333333333334,2.872,-3.98], // Fixed window transom
  [19.981,1.1310000000000002,-4.065,21.105333333333334,2.449,-4.031], // Fixed window sash
  [21.16133333333333,2.508,-4.02,23.372,2.872,-3.98], // Fixed window transom
  [22.247666666666667,1.1310000000000002,-4.065,23.372,2.449,-4.031], // Fixed window sash
  [-23.400000000000002,4.625,7.925,-16.599999999999998,4.675000000000001,8.075000000000001], // Window horizontal frame
  [-23.400000000000002,6.475,7.925,-16.599999999999998,6.525,8.075000000000001], // Window horizontal frame
  [-23.400000000000002,6.055,7.925,-16.599999999999998,6.105,8.075000000000001], // Window horizontal frame
  [-16.674999999999997,4.675000000000001,7.925000000000001,-16.625,6.475,8.075000000000001], // Window jamb
  [-18.90833333333333,4.675000000000001,7.925,-18.858333333333334,6.475,8.075], // Window jamb
  [-21.141666666666666,4.675000000000001,7.925,-21.09166666666667,6.475,8.075], // Window jamb
  [-23.375,4.675000000000001,7.925,-23.325000000000003,6.475,8.075], // Window jamb
  [-18.855333333333334,6.1080000000000005,7.98,-16.677999999999997,6.4719999999999995,8.02], // Fixed window transom
  [-18.855333333333334,4.681,8.031,-17.747666666666667,6.0489999999999995,8.065], // Fixed window sash
  [-21.08866666666667,6.1080000000000005,7.9799999999999995,-18.91133333333333,6.4719999999999995,8.02], // Fixed window transom
  [-21.08866666666667,4.681,8.031,-19.981,6.0489999999999995,8.065], // Fixed window sash
  [-23.322000000000003,6.1080000000000005,7.9799999999999995,-21.144666666666666,6.4719999999999995,8.02], // Fixed window transom
  [-23.322000000000003,4.681,8.030999999999999,-22.214333333333336,6.0489999999999995,8.065], // Fixed window sash
  [-21.8,4.824999999999999,-1.075,-18.2,4.875,-0.925], // Window horizontal frame
  [-21.8,6.475,-1.075,-18.2,6.525,-0.925], // Window horizontal frame
  [-21.8,6.055,-1.075,-18.2,6.105,-0.925], // Window horizontal frame
  [-21.775,4.875,-1.075,-21.725,6.475,-0.925], // Window jamb
  [-20.025,4.875,-1.075,-19.975,6.475,-0.925], // Window jamb
  [-18.275,4.875,-1.075,-18.225,6.475,-0.925], // Window jamb
  [-21.722,6.1080000000000005,-1.02,-20.028,6.4719999999999995,-0.98], // Fixed window transom
  [-20.894,4.880999999999999,-1.065,-20.028,6.0489999999999995,-1.031], // Fixed window sash
  [-19.972,6.1080000000000005,-1.02,-18.278,6.4719999999999995,-0.98], // Fixed window transom
  [-19.144,4.880999999999999,-1.065,-18.278,6.0489999999999995,-1.031], // Fixed window sash
  [-15.399999999999999,4.625,7.925,-8.600000000000001,4.675000000000001,8.075000000000001], // Window horizontal frame
  [-15.399999999999999,6.475,7.925,-8.600000000000001,6.525,8.075000000000001], // Window horizontal frame
  [-15.399999999999999,6.055,7.925,-8.600000000000001,6.105,8.075000000000001], // Window horizontal frame
  [-8.675,4.675000000000001,7.925000000000001,-8.625,6.475,8.075000000000001], // Window jamb
  [-10.908333333333333,4.675000000000001,7.925,-10.858333333333334,6.475,8.075], // Window jamb
  [-13.141666666666666,4.675000000000001,7.925,-13.091666666666667,6.475,8.075], // Window jamb
  [-15.375,4.675000000000001,7.925,-15.325,6.475,8.075], // Window jamb
  [-10.855333333333332,6.1080000000000005,7.98,-8.678,6.4719999999999995,8.02], // Fixed window transom
  [-10.855333333333332,4.681,8.031,-9.747666666666667,6.0489999999999995,8.065], // Fixed window sash
  [-13.088666666666667,6.1080000000000005,7.9799999999999995,-10.911333333333333,6.4719999999999995,8.02], // Fixed window transom
  [-13.088666666666667,4.681,8.031,-11.981,6.0489999999999995,8.065], // Fixed window sash
  [-15.322,6.1080000000000005,7.9799999999999995,-13.144666666666666,6.4719999999999995,8.02], // Fixed window transom
  [-15.322,4.681,8.030999999999999,-14.214333333333332,6.0489999999999995,8.065], // Fixed window sash
  [-13.8,4.824999999999999,-1.075,-10.2,4.875,-0.925], // Window horizontal frame
  [-13.8,6.475,-1.075,-10.2,6.525,-0.925], // Window horizontal frame
  [-13.8,6.055,-1.075,-10.2,6.105,-0.925], // Window horizontal frame
  [-13.775,4.875,-1.075,-13.725,6.475,-0.925], // Window jamb
  [-12.025,4.875,-1.075,-11.975,6.475,-0.925], // Window jamb
  [-10.275,4.875,-1.075,-10.225,6.475,-0.925], // Window jamb
  [-13.722,6.1080000000000005,-1.02,-12.028,6.4719999999999995,-0.98], // Fixed window transom
  [-12.894,4.880999999999999,-1.065,-12.028,6.0489999999999995,-1.031], // Fixed window sash
  [-11.972,6.1080000000000005,-1.02,-10.278,6.4719999999999995,-0.98], // Fixed window transom
  [-11.144,4.880999999999999,-1.065,-10.278,6.0489999999999995,-1.031], // Fixed window sash
  [-15.45,4.675,-4.075,-8.55,4.7250000000000005,-3.925], // Window horizontal frame
  [-15.45,6.475,-4.075,-8.55,6.525,-3.925], // Window horizontal frame
  [-15.45,6.055,-4.075,-8.55,6.105,-3.925], // Window horizontal frame
  [-15.425,4.7250000000000005,-4.075,-15.375,6.475,-3.925], // Window jamb
  [-13.158333333333333,4.7250000000000005,-4.075,-13.108333333333334,6.475,-3.925], // Window jamb
  [-10.891666666666666,4.7250000000000005,-4.075,-10.841666666666667,6.475,-3.925], // Window jamb
  [-8.625,4.7250000000000005,-4.075,-8.575,6.475,-3.925], // Window jamb
  [-15.372,6.1080000000000005,-4.02,-13.161333333333333,6.4719999999999995,-3.98], // Fixed window transom
  [-14.285666666666668,4.731,-4.065,-13.161333333333333,6.0489999999999995,-4.031], // Fixed window sash
  [-13.105333333333334,6.1080000000000005,-4.02,-10.894666666666666,6.4719999999999995,-3.98], // Fixed window transom
  [-12.019,4.731,-4.065,-10.894666666666666,6.0489999999999995,-4.031], // Fixed window sash
  [-10.838666666666667,6.1080000000000005,-4.02,-8.628,6.4719999999999995,-3.98], // Fixed window transom
  [-9.752333333333333,4.731,-4.065,-8.627999999999998,6.0489999999999995,-4.031], // Fixed window sash
  [-7.3999999999999995,4.625,7.925,-0.6000000000000005,4.675000000000001,8.075000000000001], // Window horizontal frame
  [-7.3999999999999995,6.475,7.925,-0.6000000000000005,6.525,8.075000000000001], // Window horizontal frame
  [-7.3999999999999995,6.055,7.925,-0.6000000000000005,6.105,8.075000000000001], // Window horizontal frame
  [-0.6750000000000003,4.675000000000001,7.925000000000001,-0.6250000000000004,6.475,8.075000000000001], // Window jamb
  [-2.908333333333333,4.675000000000001,7.925,-2.8583333333333334,6.475,8.075], // Window jamb
  [-5.141666666666666,4.675000000000001,7.925,-5.091666666666667,6.475,8.075], // Window jamb
  [-7.375,4.675000000000001,7.925,-7.324999999999999,6.475,8.075], // Window jamb
  [-2.8553333333333333,6.1080000000000005,7.98,-0.6779999999999999,6.4719999999999995,8.02], // Fixed window transom
  [-2.8553333333333333,4.681,8.031,-1.7476666666666665,6.0489999999999995,8.065], // Fixed window sash
  [-5.088666666666667,6.1080000000000005,7.9799999999999995,-2.9113333333333333,6.4719999999999995,8.02], // Fixed window transom
  [-5.088666666666667,4.681,8.031,-3.9810000000000003,6.0489999999999995,8.065], // Fixed window sash
  [-7.321999999999999,6.1080000000000005,7.9799999999999995,-5.144666666666666,6.4719999999999995,8.02], // Fixed window transom
  [-7.321999999999999,4.681,8.030999999999999,-6.214333333333332,6.0489999999999995,8.065], // Fixed window sash
  [-5.8,4.824999999999999,-1.075,-2.2,4.875,-0.925], // Window horizontal frame
  [-5.8,6.475,-1.075,-2.2,6.525,-0.925], // Window horizontal frame
  [-5.8,6.055,-1.075,-2.2,6.105,-0.925], // Window horizontal frame
  [-5.775,4.875,-1.075,-5.725,6.475,-0.925], // Window jamb
  [-4.025,4.875,-1.075,-3.975,6.475,-0.925], // Window jamb
  [-2.275,4.875,-1.075,-2.225,6.475,-0.925], // Window jamb
  [-5.7219999999999995,6.1080000000000005,-1.02,-4.0280000000000005,6.4719999999999995,-0.98], // Fixed window transom
  [-4.894,4.880999999999999,-1.065,-4.0280000000000005,6.0489999999999995,-1.031], // Fixed window sash
  [-3.972,6.1080000000000005,-1.02,-2.278,6.4719999999999995,-0.98], // Fixed window transom
  [-3.144,4.880999999999999,-1.065,-2.278,6.0489999999999995,-1.031], // Fixed window sash
  [-7.45,4.675,-4.075,-0.5499999999999998,4.7250000000000005,-3.925], // Window horizontal frame
  [-7.45,6.475,-4.075,-0.5499999999999998,6.525,-3.925], // Window horizontal frame
  [-7.45,6.055,-4.075,-0.5499999999999998,6.105,-3.925], // Window horizontal frame
  [-7.425000000000001,4.7250000000000005,-4.075,-7.375,6.475,-3.925], // Window jamb
  [-5.158333333333333,4.7250000000000005,-4.075,-5.108333333333333,6.475,-3.925], // Window jamb
  [-2.891666666666666,4.7250000000000005,-4.075,-2.8416666666666663,6.475,-3.925], // Window jamb
  [-0.6249999999999996,4.7250000000000005,-4.075,-0.5749999999999997,6.475,-3.925], // Window jamb
  [-7.372,6.1080000000000005,-4.02,-5.161333333333333,6.4719999999999995,-3.98], // Fixed window transom
  [-6.285666666666667,4.731,-4.065,-5.161333333333333,6.0489999999999995,-4.031], // Fixed window sash
  [-5.105333333333333,6.1080000000000005,-4.02,-2.8946666666666667,6.4719999999999995,-3.98], // Fixed window transom
  [-4.019,4.731,-4.065,-2.8946666666666667,6.0489999999999995,-4.031], // Fixed window sash
  [-2.838666666666666,6.1080000000000005,-4.02,-0.6279999999999992,6.4719999999999995,-3.98], // Fixed window transom
  [-1.7523333333333322,4.731,-4.065,-0.6279999999999988,6.0489999999999995,-4.031], // Fixed window sash
  [0.6000000000000005,4.625,7.925,7.3999999999999995,4.675000000000001,8.075000000000001], // Window horizontal frame
  [0.6000000000000005,6.475,7.925,7.3999999999999995,6.525,8.075000000000001], // Window horizontal frame
  [0.6000000000000005,6.055,7.925,7.3999999999999995,6.105,8.075000000000001], // Window horizontal frame
  [7.324999999999999,4.675000000000001,7.925000000000001,7.375,6.475,8.075000000000001], // Window jamb
  [5.091666666666667,4.675000000000001,7.925,5.141666666666667,6.475,8.075], // Window jamb
  [2.858333333333334,4.675000000000001,7.925,2.9083333333333337,6.475,8.075], // Window jamb
  [0.6250000000000004,4.675000000000001,7.925,0.6750000000000003,6.475,8.075], // Window jamb
  [5.144666666666667,6.1080000000000005,7.98,7.322,6.4719999999999995,8.02], // Fixed window transom
  [5.144666666666667,4.681,8.031,6.2523333333333335,6.0489999999999995,8.065], // Fixed window sash
  [2.9113333333333333,6.1080000000000005,7.9799999999999995,5.088666666666667,6.4719999999999995,8.02], // Fixed window transom
  [2.9113333333333333,4.681,8.031,4.019,6.0489999999999995,8.065], // Fixed window sash
  [0.6780000000000008,6.1080000000000005,7.9799999999999995,2.855333333333334,6.4719999999999995,8.02], // Fixed window transom
  [0.6780000000000008,4.681,8.030999999999999,1.7856666666666676,6.0489999999999995,8.065], // Fixed window sash
  [2.2,4.824999999999999,-1.075,5.8,4.875,-0.925], // Window horizontal frame
  [2.2,6.475,-1.075,5.8,6.525,-0.925], // Window horizontal frame
  [2.2,6.055,-1.075,5.8,6.105,-0.925], // Window horizontal frame
  [2.225,4.875,-1.075,2.275,6.475,-0.925], // Window jamb
  [3.975,4.875,-1.075,4.025,6.475,-0.925], // Window jamb
  [5.725,4.875,-1.075,5.775,6.475,-0.925], // Window jamb
  [2.278,6.1080000000000005,-1.02,3.972,6.4719999999999995,-0.98], // Fixed window transom
  [3.106,4.880999999999999,-1.065,3.972,6.0489999999999995,-1.031], // Fixed window sash
  [4.0280000000000005,6.1080000000000005,-1.02,5.7219999999999995,6.4719999999999995,-0.98], // Fixed window transom
  [4.856,4.880999999999999,-1.065,5.7219999999999995,6.0489999999999995,-1.031], // Fixed window sash
  [0.5499999999999998,4.675,-4.075,7.45,4.7250000000000005,-3.925], // Window horizontal frame
  [0.5499999999999998,6.475,-4.075,7.45,6.525,-3.925], // Window horizontal frame
  [0.5499999999999998,6.055,-4.075,7.45,6.105,-3.925], // Window horizontal frame
  [0.5749999999999997,4.7250000000000005,-4.075,0.6249999999999996,6.475,-3.925], // Window jamb
  [2.841666666666667,4.7250000000000005,-4.075,2.8916666666666666,6.475,-3.925], // Window jamb
  [5.108333333333334,4.7250000000000005,-4.075,5.158333333333333,6.475,-3.925], // Window jamb
  [7.375,4.7250000000000005,-4.075,7.425000000000001,6.475,-3.925], // Window jamb
  [0.6280000000000001,6.1080000000000005,-4.02,2.8386666666666667,6.4719999999999995,-3.98], // Fixed window transom
  [1.7143333333333333,4.731,-4.065,2.8386666666666667,6.0489999999999995,-4.031], // Fixed window sash
  [2.8946666666666667,6.1080000000000005,-4.02,5.105333333333333,6.4719999999999995,-3.98], // Fixed window transom
  [3.981,4.731,-4.065,5.105333333333333,6.0489999999999995,-4.031], // Fixed window sash
  [5.161333333333334,6.1080000000000005,-4.02,7.372000000000001,6.4719999999999995,-3.98], // Fixed window transom
  [6.247666666666667,4.731,-4.065,7.372000000000002,6.0489999999999995,-4.031], // Fixed window sash
  [8.600000000000001,4.625,7.925,15.399999999999999,4.675000000000001,8.075000000000001], // Window horizontal frame
  [8.600000000000001,6.475,7.925,15.399999999999999,6.525,8.075000000000001], // Window horizontal frame
  [8.600000000000001,6.055,7.925,15.399999999999999,6.105,8.075000000000001], // Window horizontal frame
  [15.325,4.675000000000001,7.925000000000001,15.375,6.475,8.075000000000001], // Window jamb
  [13.091666666666667,4.675000000000001,7.925,13.141666666666666,6.475,8.075], // Window jamb
  [10.858333333333334,4.675000000000001,7.925,10.908333333333333,6.475,8.075], // Window jamb
  [8.625,4.675000000000001,7.925,8.675,6.475,8.075], // Window jamb
  [13.144666666666668,6.1080000000000005,7.98,15.322,6.4719999999999995,8.02], // Fixed window transom
  [13.144666666666668,4.681,8.031,14.252333333333333,6.0489999999999995,8.065], // Fixed window sash
  [10.911333333333333,6.1080000000000005,7.9799999999999995,13.088666666666667,6.4719999999999995,8.02], // Fixed window transom
  [10.911333333333333,4.681,8.031,12.019,6.0489999999999995,8.065], // Fixed window sash
  [8.678,6.1080000000000005,7.9799999999999995,10.855333333333334,6.4719999999999995,8.02], // Fixed window transom
  [8.678,4.681,8.030999999999999,9.785666666666668,6.0489999999999995,8.065], // Fixed window sash
  [10.2,4.824999999999999,-1.075,13.8,4.875,-0.925], // Window horizontal frame
  [10.2,6.475,-1.075,13.8,6.525,-0.925], // Window horizontal frame
  [10.2,6.055,-1.075,13.8,6.105,-0.925], // Window horizontal frame
  [10.225,4.875,-1.075,10.275,6.475,-0.925], // Window jamb
  [11.975,4.875,-1.075,12.025,6.475,-0.925], // Window jamb
  [13.725,4.875,-1.075,13.775,6.475,-0.925], // Window jamb
  [10.278,6.1080000000000005,-1.02,11.972,6.4719999999999995,-0.98], // Fixed window transom
  [11.106,4.880999999999999,-1.065,11.972,6.0489999999999995,-1.031], // Fixed window sash
  [12.028,6.1080000000000005,-1.02,13.722,6.4719999999999995,-0.98], // Fixed window transom
  [12.856,4.880999999999999,-1.065,13.722,6.0489999999999995,-1.031], // Fixed window sash
  [8.55,4.675,-4.075,15.45,4.7250000000000005,-3.925], // Window horizontal frame
  [8.55,6.475,-4.075,15.45,6.525,-3.925], // Window horizontal frame
  [8.55,6.055,-4.075,15.45,6.105,-3.925], // Window horizontal frame
  [8.575,4.7250000000000005,-4.075,8.625,6.475,-3.925], // Window jamb
  [10.841666666666667,4.7250000000000005,-4.075,10.891666666666666,6.475,-3.925], // Window jamb
  [13.108333333333334,4.7250000000000005,-4.075,13.158333333333333,6.475,-3.925], // Window jamb
  [15.375,4.7250000000000005,-4.075,15.425,6.475,-3.925], // Window jamb
  [8.628,6.1080000000000005,-4.02,10.838666666666667,6.4719999999999995,-3.98], // Fixed window transom
  [9.714333333333332,4.731,-4.065,10.838666666666667,6.0489999999999995,-4.031], // Fixed window sash
  [10.894666666666666,6.1080000000000005,-4.02,13.105333333333334,6.4719999999999995,-3.98], // Fixed window transom
  [11.981,4.731,-4.065,13.105333333333334,6.0489999999999995,-4.031], // Fixed window sash
  [13.161333333333333,6.1080000000000005,-4.02,15.372,6.4719999999999995,-3.98], // Fixed window transom
  [14.247666666666667,4.731,-4.065,15.372000000000002,6.0489999999999995,-4.031], // Fixed window sash
  [16.599999999999998,4.625,7.925,23.400000000000002,4.675000000000001,8.075000000000001], // Window horizontal frame
  [16.599999999999998,6.475,7.925,23.400000000000002,6.525,8.075000000000001], // Window horizontal frame
  [16.599999999999998,6.055,7.925,23.400000000000002,6.105,8.075000000000001], // Window horizontal frame
  [23.325000000000003,4.675000000000001,7.925000000000001,23.375,6.475,8.075000000000001], // Window jamb
  [21.09166666666667,4.675000000000001,7.925,21.141666666666666,6.475,8.075], // Window jamb
  [18.858333333333334,4.675000000000001,7.925,18.90833333333333,6.475,8.075], // Window jamb
  [16.625,4.675000000000001,7.925,16.674999999999997,6.475,8.075], // Window jamb
  [21.144666666666666,6.1080000000000005,7.98,23.322000000000003,6.4719999999999995,8.02], // Fixed window transom
  [21.144666666666666,4.681,8.031,22.252333333333333,6.0489999999999995,8.065], // Fixed window sash
  [18.91133333333333,6.1080000000000005,7.9799999999999995,21.08866666666667,6.4719999999999995,8.02], // Fixed window transom
  [18.91133333333333,4.681,8.031,20.019,6.0489999999999995,8.065], // Fixed window sash
  [16.677999999999997,6.1080000000000005,7.9799999999999995,18.855333333333334,6.4719999999999995,8.02], // Fixed window transom
  [16.677999999999997,4.681,8.030999999999999,17.785666666666664,6.0489999999999995,8.065], // Fixed window sash
  [18.2,4.824999999999999,-1.075,21.8,4.875,-0.925], // Window horizontal frame
  [18.2,6.475,-1.075,21.8,6.525,-0.925], // Window horizontal frame
  [18.2,6.055,-1.075,21.8,6.105,-0.925], // Window horizontal frame
  [18.225,4.875,-1.075,18.275,6.475,-0.925], // Window jamb
  [19.975,4.875,-1.075,20.025,6.475,-0.925], // Window jamb
  [21.725,4.875,-1.075,21.775,6.475,-0.925], // Window jamb
  [18.278,6.1080000000000005,-1.02,19.972,6.4719999999999995,-0.98], // Fixed window transom
  [19.106,4.880999999999999,-1.065,19.972,6.0489999999999995,-1.031], // Fixed window sash
  [20.028,6.1080000000000005,-1.02,21.722,6.4719999999999995,-0.98], // Fixed window transom
  [20.856,4.880999999999999,-1.065,21.722,6.0489999999999995,-1.031], // Fixed window sash
  [16.55,4.675,-4.075,23.45,4.7250000000000005,-3.925], // Window horizontal frame
  [16.55,6.475,-4.075,23.45,6.525,-3.925], // Window horizontal frame
  [16.55,6.055,-4.075,23.45,6.105,-3.925], // Window horizontal frame
  [16.575000000000003,4.7250000000000005,-4.075,16.625,6.475,-3.925], // Window jamb
  [18.84166666666667,4.7250000000000005,-4.075,18.891666666666666,6.475,-3.925], // Window jamb
  [21.108333333333334,4.7250000000000005,-4.075,21.15833333333333,6.475,-3.925], // Window jamb
  [23.375,4.7250000000000005,-4.075,23.424999999999997,6.475,-3.925], // Window jamb
  [16.628,6.1080000000000005,-4.02,18.83866666666667,6.4719999999999995,-3.98], // Fixed window transom
  [17.714333333333336,4.731,-4.065,18.83866666666667,6.0489999999999995,-4.031], // Fixed window sash
  [18.894666666666666,6.1080000000000005,-4.02,21.105333333333334,6.4719999999999995,-3.98], // Fixed window transom
  [19.981,4.731,-4.065,21.105333333333334,6.0489999999999995,-4.031], // Fixed window sash
  [21.16133333333333,6.1080000000000005,-4.02,23.372,6.4719999999999995,-3.98], // Fixed window transom
  [22.247666666666667,4.731,-4.065,23.372,6.0489999999999995,-4.031], // Fixed window sash
  [-23.400000000000002,8.225,7.925,-16.599999999999998,8.275,8.075000000000001], // Window horizontal frame
  [-23.400000000000002,10.075,7.925,-16.599999999999998,10.125,8.075000000000001], // Window horizontal frame
  [-23.400000000000002,9.655,7.925,-16.599999999999998,9.705,8.075000000000001], // Window horizontal frame
  [-16.674999999999997,8.275,7.925000000000001,-16.625,10.075,8.075000000000001], // Window jamb
  [-18.90833333333333,8.275,7.925,-18.858333333333334,10.075,8.075], // Window jamb
  [-21.141666666666666,8.275,7.925,-21.09166666666667,10.075,8.075], // Window jamb
  [-23.375,8.275,7.925,-23.325000000000003,10.075,8.075], // Window jamb
  [-18.855333333333334,9.708,7.98,-16.677999999999997,10.072,8.02], // Fixed window transom
  [-18.855333333333334,8.281,8.031,-17.747666666666667,9.649,8.065], // Fixed window sash
  [-21.08866666666667,9.708,7.9799999999999995,-18.91133333333333,10.072,8.02], // Fixed window transom
  [-21.08866666666667,8.281,8.031,-19.981,9.649,8.065], // Fixed window sash
  [-23.322000000000003,9.708,7.9799999999999995,-21.144666666666666,10.072,8.02], // Fixed window transom
  [-23.322000000000003,8.281,8.030999999999999,-22.214333333333336,9.649,8.065], // Fixed window sash
  [-21.8,8.424999999999999,-1.075,-18.2,8.475,-0.925], // Window horizontal frame
  [-21.8,10.075,-1.075,-18.2,10.125,-0.925], // Window horizontal frame
  [-21.8,9.655,-1.075,-18.2,9.705,-0.925], // Window horizontal frame
  [-21.775,8.475,-1.075,-21.725,10.075,-0.925], // Window jamb
  [-20.025,8.475,-1.075,-19.975,10.075,-0.925], // Window jamb
  [-18.275,8.475,-1.075,-18.225,10.075,-0.925], // Window jamb
  [-21.722,9.708,-1.02,-20.028,10.072,-0.98], // Fixed window transom
  [-20.894,8.481,-1.065,-20.028,9.649,-1.031], // Fixed window sash
  [-19.972,9.708,-1.02,-18.278,10.072,-0.98], // Fixed window transom
  [-19.144,8.481,-1.065,-18.278,9.649,-1.031], // Fixed window sash
  [-15.399999999999999,8.225,7.925,-8.600000000000001,8.275,8.075000000000001], // Window horizontal frame
  [-15.399999999999999,10.075,7.925,-8.600000000000001,10.125,8.075000000000001], // Window horizontal frame
  [-15.399999999999999,9.655,7.925,-8.600000000000001,9.705,8.075000000000001], // Window horizontal frame
  [-8.675,8.275,7.925000000000001,-8.625,10.075,8.075000000000001], // Window jamb
  [-10.908333333333333,8.275,7.925,-10.858333333333334,10.075,8.075], // Window jamb
  [-13.141666666666666,8.275,7.925,-13.091666666666667,10.075,8.075], // Window jamb
  [-15.375,8.275,7.925,-15.325,10.075,8.075], // Window jamb
  [-10.855333333333332,9.708,7.98,-8.678,10.072,8.02], // Fixed window transom
  [-10.855333333333332,8.281,8.031,-9.747666666666667,9.649,8.065], // Fixed window sash
  [-13.088666666666667,9.708,7.9799999999999995,-10.911333333333333,10.072,8.02], // Fixed window transom
  [-13.088666666666667,8.281,8.031,-11.981,9.649,8.065], // Fixed window sash
  [-15.322,9.708,7.9799999999999995,-13.144666666666666,10.072,8.02], // Fixed window transom
  [-15.322,8.281,8.030999999999999,-14.214333333333332,9.649,8.065], // Fixed window sash
  [-13.8,8.424999999999999,-1.075,-10.2,8.475,-0.925], // Window horizontal frame
  [-13.8,10.075,-1.075,-10.2,10.125,-0.925], // Window horizontal frame
  [-13.8,9.655,-1.075,-10.2,9.705,-0.925], // Window horizontal frame
  [-13.775,8.475,-1.075,-13.725,10.075,-0.925], // Window jamb
  [-12.025,8.475,-1.075,-11.975,10.075,-0.925], // Window jamb
  [-10.275,8.475,-1.075,-10.225,10.075,-0.925], // Window jamb
  [-13.722,9.708,-1.02,-12.028,10.072,-0.98], // Fixed window transom
  [-12.894,8.481,-1.065,-12.028,9.649,-1.031], // Fixed window sash
  [-11.972,9.708,-1.02,-10.278,10.072,-0.98], // Fixed window transom
  [-11.144,8.481,-1.065,-10.278,9.649,-1.031], // Fixed window sash
  [-15.45,8.275,-4.075,-8.55,8.325000000000001,-3.925], // Window horizontal frame
  [-15.45,10.075,-4.075,-8.55,10.125,-3.925], // Window horizontal frame
  [-15.45,9.655,-4.075,-8.55,9.705,-3.925], // Window horizontal frame
  [-15.425,8.325000000000001,-4.075,-15.375,10.075,-3.925], // Window jamb
  [-13.158333333333333,8.325000000000001,-4.075,-13.108333333333334,10.075,-3.925], // Window jamb
  [-10.891666666666666,8.325000000000001,-4.075,-10.841666666666667,10.075,-3.925], // Window jamb
  [-8.625,8.325000000000001,-4.075,-8.575,10.075,-3.925], // Window jamb
  [-15.372,9.708,-4.02,-13.161333333333333,10.072,-3.98], // Fixed window transom
  [-14.285666666666668,8.331000000000001,-4.065,-13.161333333333333,9.649,-4.031], // Fixed window sash
  [-13.105333333333334,9.708,-4.02,-10.894666666666666,10.072,-3.98], // Fixed window transom
  [-12.019,8.331000000000001,-4.065,-10.894666666666666,9.649,-4.031], // Fixed window sash
  [-10.838666666666667,9.708,-4.02,-8.628,10.072,-3.98], // Fixed window transom
  [-9.752333333333333,8.331000000000001,-4.065,-8.627999999999998,9.649,-4.031], // Fixed window sash
  [-7.3999999999999995,8.225,7.925,-0.6000000000000005,8.275,8.075000000000001], // Window horizontal frame
  [-7.3999999999999995,10.075,7.925,-0.6000000000000005,10.125,8.075000000000001], // Window horizontal frame
  [-7.3999999999999995,9.655,7.925,-0.6000000000000005,9.705,8.075000000000001], // Window horizontal frame
  [-0.6750000000000003,8.275,7.925000000000001,-0.6250000000000004,10.075,8.075000000000001], // Window jamb
  [-2.908333333333333,8.275,7.925,-2.8583333333333334,10.075,8.075], // Window jamb
  [-5.141666666666666,8.275,7.925,-5.091666666666667,10.075,8.075], // Window jamb
  [-7.375,8.275,7.925,-7.324999999999999,10.075,8.075], // Window jamb
  [-2.8553333333333333,9.708,7.98,-0.6779999999999999,10.072,8.02], // Fixed window transom
  [-2.8553333333333333,8.281,8.031,-1.7476666666666665,9.649,8.065], // Fixed window sash
  [-5.088666666666667,9.708,7.9799999999999995,-2.9113333333333333,10.072,8.02], // Fixed window transom
  [-5.088666666666667,8.281,8.031,-3.9810000000000003,9.649,8.065], // Fixed window sash
  [-7.321999999999999,9.708,7.9799999999999995,-5.144666666666666,10.072,8.02], // Fixed window transom
  [-7.321999999999999,8.281,8.030999999999999,-6.214333333333332,9.649,8.065], // Fixed window sash
  [-5.8,8.424999999999999,-1.075,-2.2,8.475,-0.925], // Window horizontal frame
  [-5.8,10.075,-1.075,-2.2,10.125,-0.925], // Window horizontal frame
  [-5.8,9.655,-1.075,-2.2,9.705,-0.925], // Window horizontal frame
  [-5.775,8.475,-1.075,-5.725,10.075,-0.925], // Window jamb
  [-4.025,8.475,-1.075,-3.975,10.075,-0.925], // Window jamb
  [-2.275,8.475,-1.075,-2.225,10.075,-0.925], // Window jamb
  [-5.7219999999999995,9.708,-1.02,-4.0280000000000005,10.072,-0.98], // Fixed window transom
  [-4.894,8.481,-1.065,-4.0280000000000005,9.649,-1.031], // Fixed window sash
  [-3.972,9.708,-1.02,-2.278,10.072,-0.98], // Fixed window transom
  [-3.144,8.481,-1.065,-2.278,9.649,-1.031], // Fixed window sash
  [-7.45,8.275,-4.075,-0.5499999999999998,8.325000000000001,-3.925], // Window horizontal frame
  [-7.45,10.075,-4.075,-0.5499999999999998,10.125,-3.925], // Window horizontal frame
  [-7.45,9.655,-4.075,-0.5499999999999998,9.705,-3.925], // Window horizontal frame
  [-7.425000000000001,8.325000000000001,-4.075,-7.375,10.075,-3.925], // Window jamb
  [-5.158333333333333,8.325000000000001,-4.075,-5.108333333333333,10.075,-3.925], // Window jamb
  [-2.891666666666666,8.325000000000001,-4.075,-2.8416666666666663,10.075,-3.925], // Window jamb
  [-0.6249999999999996,8.325000000000001,-4.075,-0.5749999999999997,10.075,-3.925], // Window jamb
  [-7.372,9.708,-4.02,-5.161333333333333,10.072,-3.98], // Fixed window transom
  [-6.285666666666667,8.331000000000001,-4.065,-5.161333333333333,9.649,-4.031], // Fixed window sash
  [-5.105333333333333,9.708,-4.02,-2.8946666666666667,10.072,-3.98], // Fixed window transom
  [-4.019,8.331000000000001,-4.065,-2.8946666666666667,9.649,-4.031], // Fixed window sash
  [-2.838666666666666,9.708,-4.02,-0.6279999999999992,10.072,-3.98], // Fixed window transom
  [-1.7523333333333322,8.331000000000001,-4.065,-0.6279999999999988,9.649,-4.031], // Fixed window sash
  [0.6000000000000005,8.225,7.925,7.3999999999999995,8.275,8.075000000000001], // Window horizontal frame
  [0.6000000000000005,10.075,7.925,7.3999999999999995,10.125,8.075000000000001], // Window horizontal frame
  [0.6000000000000005,9.655,7.925,7.3999999999999995,9.705,8.075000000000001], // Window horizontal frame
  [7.324999999999999,8.275,7.925000000000001,7.375,10.075,8.075000000000001], // Window jamb
  [5.091666666666667,8.275,7.925,5.141666666666667,10.075,8.075], // Window jamb
  [2.858333333333334,8.275,7.925,2.9083333333333337,10.075,8.075], // Window jamb
  [0.6250000000000004,8.275,7.925,0.6750000000000003,10.075,8.075], // Window jamb
  [5.144666666666667,9.708,7.98,7.322,10.072,8.02], // Fixed window transom
  [5.144666666666667,8.281,8.031,6.2523333333333335,9.649,8.065], // Fixed window sash
  [2.9113333333333333,9.708,7.9799999999999995,5.088666666666667,10.072,8.02], // Fixed window transom
  [2.9113333333333333,8.281,8.031,4.019,9.649,8.065], // Fixed window sash
  [0.6780000000000008,9.708,7.9799999999999995,2.855333333333334,10.072,8.02], // Fixed window transom
  [0.6780000000000008,8.281,8.030999999999999,1.7856666666666676,9.649,8.065], // Fixed window sash
  [2.2,8.424999999999999,-1.075,5.8,8.475,-0.925], // Window horizontal frame
  [2.2,10.075,-1.075,5.8,10.125,-0.925], // Window horizontal frame
  [2.2,9.655,-1.075,5.8,9.705,-0.925], // Window horizontal frame
  [2.225,8.475,-1.075,2.275,10.075,-0.925], // Window jamb
  [3.975,8.475,-1.075,4.025,10.075,-0.925], // Window jamb
  [5.725,8.475,-1.075,5.775,10.075,-0.925], // Window jamb
  [2.278,9.708,-1.02,3.972,10.072,-0.98], // Fixed window transom
  [3.106,8.481,-1.065,3.972,9.649,-1.031], // Fixed window sash
  [4.0280000000000005,9.708,-1.02,5.7219999999999995,10.072,-0.98], // Fixed window transom
  [4.856,8.481,-1.065,5.7219999999999995,9.649,-1.031], // Fixed window sash
  [0.5499999999999998,8.275,-4.075,7.45,8.325000000000001,-3.925], // Window horizontal frame
  [0.5499999999999998,10.075,-4.075,7.45,10.125,-3.925], // Window horizontal frame
  [0.5499999999999998,9.655,-4.075,7.45,9.705,-3.925], // Window horizontal frame
  [0.5749999999999997,8.325000000000001,-4.075,0.6249999999999996,10.075,-3.925], // Window jamb
  [2.841666666666667,8.325000000000001,-4.075,2.8916666666666666,10.075,-3.925], // Window jamb
  [5.108333333333334,8.325000000000001,-4.075,5.158333333333333,10.075,-3.925], // Window jamb
  [7.375,8.325000000000001,-4.075,7.425000000000001,10.075,-3.925], // Window jamb
  [0.6280000000000001,9.708,-4.02,2.8386666666666667,10.072,-3.98], // Fixed window transom
  [1.7143333333333333,8.331000000000001,-4.065,2.8386666666666667,9.649,-4.031], // Fixed window sash
  [2.8946666666666667,9.708,-4.02,5.105333333333333,10.072,-3.98], // Fixed window transom
  [3.981,8.331000000000001,-4.065,5.105333333333333,9.649,-4.031], // Fixed window sash
  [5.161333333333334,9.708,-4.02,7.372000000000001,10.072,-3.98], // Fixed window transom
  [6.247666666666667,8.331000000000001,-4.065,7.372000000000002,9.649,-4.031], // Fixed window sash
  [8.600000000000001,8.225,7.925,15.399999999999999,8.275,8.075000000000001], // Window horizontal frame
  [8.600000000000001,10.075,7.925,15.399999999999999,10.125,8.075000000000001], // Window horizontal frame
  [8.600000000000001,9.655,7.925,15.399999999999999,9.705,8.075000000000001], // Window horizontal frame
  [15.325,8.275,7.925000000000001,15.375,10.075,8.075000000000001], // Window jamb
  [13.091666666666667,8.275,7.925,13.141666666666666,10.075,8.075], // Window jamb
  [10.858333333333334,8.275,7.925,10.908333333333333,10.075,8.075], // Window jamb
  [8.625,8.275,7.925,8.675,10.075,8.075], // Window jamb
  [13.144666666666668,9.708,7.98,15.322,10.072,8.02], // Fixed window transom
  [13.144666666666668,8.281,8.031,14.252333333333333,9.649,8.065], // Fixed window sash
  [10.911333333333333,9.708,7.9799999999999995,13.088666666666667,10.072,8.02], // Fixed window transom
  [10.911333333333333,8.281,8.031,12.019,9.649,8.065], // Fixed window sash
  [8.678,9.708,7.9799999999999995,10.855333333333334,10.072,8.02], // Fixed window transom
  [8.678,8.281,8.030999999999999,9.785666666666668,9.649,8.065], // Fixed window sash
  [10.2,8.424999999999999,-1.075,13.8,8.475,-0.925], // Window horizontal frame
  [10.2,10.075,-1.075,13.8,10.125,-0.925], // Window horizontal frame
  [10.2,9.655,-1.075,13.8,9.705,-0.925], // Window horizontal frame
  [10.225,8.475,-1.075,10.275,10.075,-0.925], // Window jamb
  [11.975,8.475,-1.075,12.025,10.075,-0.925], // Window jamb
  [13.725,8.475,-1.075,13.775,10.075,-0.925], // Window jamb
  [10.278,9.708,-1.02,11.972,10.072,-0.98], // Fixed window transom
  [11.106,8.481,-1.065,11.972,9.649,-1.031], // Fixed window sash
  [12.028,9.708,-1.02,13.722,10.072,-0.98], // Fixed window transom
  [12.856,8.481,-1.065,13.722,9.649,-1.031], // Fixed window sash
  [8.55,8.275,-4.075,15.45,8.325000000000001,-3.925], // Window horizontal frame
  [8.55,10.075,-4.075,15.45,10.125,-3.925], // Window horizontal frame
  [8.55,9.655,-4.075,15.45,9.705,-3.925], // Window horizontal frame
  [8.575,8.325000000000001,-4.075,8.625,10.075,-3.925], // Window jamb
  [10.841666666666667,8.325000000000001,-4.075,10.891666666666666,10.075,-3.925], // Window jamb
  [13.108333333333334,8.325000000000001,-4.075,13.158333333333333,10.075,-3.925], // Window jamb
  [15.375,8.325000000000001,-4.075,15.425,10.075,-3.925], // Window jamb
  [8.628,9.708,-4.02,10.838666666666667,10.072,-3.98], // Fixed window transom
  [9.714333333333332,8.331000000000001,-4.065,10.838666666666667,9.649,-4.031], // Fixed window sash
  [10.894666666666666,9.708,-4.02,13.105333333333334,10.072,-3.98], // Fixed window transom
  [11.981,8.331000000000001,-4.065,13.105333333333334,9.649,-4.031], // Fixed window sash
  [13.161333333333333,9.708,-4.02,15.372,10.072,-3.98], // Fixed window transom
  [14.247666666666667,8.331000000000001,-4.065,15.372000000000002,9.649,-4.031], // Fixed window sash
  [16.599999999999998,8.225,7.925,23.400000000000002,8.275,8.075000000000001], // Window horizontal frame
  [16.599999999999998,10.075,7.925,23.400000000000002,10.125,8.075000000000001], // Window horizontal frame
  [16.599999999999998,9.655,7.925,23.400000000000002,9.705,8.075000000000001], // Window horizontal frame
  [23.325000000000003,8.275,7.925000000000001,23.375,10.075,8.075000000000001], // Window jamb
  [21.09166666666667,8.275,7.925,21.141666666666666,10.075,8.075], // Window jamb
  [18.858333333333334,8.275,7.925,18.90833333333333,10.075,8.075], // Window jamb
  [16.625,8.275,7.925,16.674999999999997,10.075,8.075], // Window jamb
  [21.144666666666666,9.708,7.98,23.322000000000003,10.072,8.02], // Fixed window transom
  [21.144666666666666,8.281,8.031,22.252333333333333,9.649,8.065], // Fixed window sash
  [18.91133333333333,9.708,7.9799999999999995,21.08866666666667,10.072,8.02], // Fixed window transom
  [18.91133333333333,8.281,8.031,20.019,9.649,8.065], // Fixed window sash
  [16.677999999999997,9.708,7.9799999999999995,18.855333333333334,10.072,8.02], // Fixed window transom
  [16.677999999999997,8.281,8.030999999999999,17.785666666666664,9.649,8.065], // Fixed window sash
  [18.2,8.424999999999999,-1.075,21.8,8.475,-0.925], // Window horizontal frame
  [18.2,10.075,-1.075,21.8,10.125,-0.925], // Window horizontal frame
  [18.2,9.655,-1.075,21.8,9.705,-0.925], // Window horizontal frame
  [18.225,8.475,-1.075,18.275,10.075,-0.925], // Window jamb
  [19.975,8.475,-1.075,20.025,10.075,-0.925], // Window jamb
  [21.725,8.475,-1.075,21.775,10.075,-0.925], // Window jamb
  [18.278,9.708,-1.02,19.972,10.072,-0.98], // Fixed window transom
  [19.106,8.481,-1.065,19.972,9.649,-1.031], // Fixed window sash
  [20.028,9.708,-1.02,21.722,10.072,-0.98], // Fixed window transom
  [20.856,8.481,-1.065,21.722,9.649,-1.031], // Fixed window sash
  [16.55,8.275,-4.075,23.45,8.325000000000001,-3.925], // Window horizontal frame
  [16.55,10.075,-4.075,23.45,10.125,-3.925], // Window horizontal frame
  [16.55,9.655,-4.075,23.45,9.705,-3.925], // Window horizontal frame
  [16.575000000000003,8.325000000000001,-4.075,16.625,10.075,-3.925], // Window jamb
  [18.84166666666667,8.325000000000001,-4.075,18.891666666666666,10.075,-3.925], // Window jamb
  [21.108333333333334,8.325000000000001,-4.075,21.15833333333333,10.075,-3.925], // Window jamb
  [23.375,8.325000000000001,-4.075,23.424999999999997,10.075,-3.925], // Window jamb
  [16.628,9.708,-4.02,18.83866666666667,10.072,-3.98], // Fixed window transom
  [17.714333333333336,8.331000000000001,-4.065,18.83866666666667,9.649,-4.031], // Fixed window sash
  [18.894666666666666,9.708,-4.02,21.105333333333334,10.072,-3.98], // Fixed window transom
  [19.981,8.331000000000001,-4.065,21.105333333333334,9.649,-4.031], // Fixed window sash
  [21.16133333333333,9.708,-4.02,23.372,10.072,-3.98], // Fixed window transom
  [22.247666666666667,8.331000000000001,-4.065,23.372,9.649,-4.031], // Fixed window sash
  [-30.075,1.0250000000000001,-11.55,-29.925,1.075,-4.45], // Window horizontal frame
  [-30.075,2.875,-11.55,-29.925,2.925,-4.45], // Window horizontal frame
  [-30.075,2.455,-11.55,-29.925,2.505,-4.45], // Window horizontal frame
  [-30.075,1.0750000000000002,-4.525,-29.925,2.875,-4.475], // Window jamb
  [-30.075,1.0750000000000002,-6.858333333333333,-29.925,2.875,-6.808333333333334], // Window jamb
  [-30.075,1.0750000000000002,-9.191666666666666,-29.925,2.875,-9.141666666666667], // Window jamb
  [-30.075,1.0750000000000002,-11.525,-29.925,2.875,-11.475], // Window jamb
  [-30.02,2.508,-6.8053333333333335,-29.98,2.872,-4.5280000000000005], // Fixed window transom
  [-30.065,1.081,-6.8053333333333335,-30.031,2.449,-5.647666666666667], // Fixed window sash
  [-30.02,2.508,-9.138666666666667,-29.98,2.872,-6.8613333333333335], // Fixed window transom
  [-30.065,1.081,-9.138666666666667,-30.031,2.449,-7.981], // Fixed window sash
  [-30.02,2.508,-11.472000000000001,-29.98,2.872,-9.194666666666667], // Fixed window transom
  [-30.065,1.081,-11.472000000000001,-30.031,2.449,-10.314333333333334], // Fixed window sash
  [-21.075,1.225,-11.5,-20.925,1.275,-6.350000000000001], // Window horizontal frame
  [-21.075,2.875,-11.5,-20.925,2.925,-6.350000000000001], // Window horizontal frame
  [-21.075,2.455,-11.5,-20.925,2.505,-6.350000000000001], // Window horizontal frame
  [-21.075,1.275,-11.475,-20.925,2.875,-11.425], // Window jamb
  [-21.075,1.275,-8.950000000000001,-20.925,2.875,-8.9], // Window jamb
  [-21.075,1.275,-6.425000000000001,-20.925,2.875,-6.375000000000002], // Window jamb
  [-21.02,2.508,-11.422,-20.98,2.872,-8.953000000000001], // Fixed window transom
  [-20.969,1.2810000000000001,-10.2065,-20.935,2.449,-8.953000000000001], // Fixed window sash
  [-21.02,2.508,-8.897,-20.98,2.872,-6.428000000000001], // Fixed window transom
  [-20.969,1.2810000000000001,-7.6815000000000015,-20.935,2.449,-6.428000000000001], // Fixed window sash
  [-18.075,1.0750000000000002,-11.45,-17.925,1.125,-4.55], // Window horizontal frame
  [-18.075,2.875,-11.45,-17.925,2.925,-4.55], // Window horizontal frame
  [-18.075,2.455,-11.45,-17.925,2.505,-4.55], // Window horizontal frame
  [-18.075,1.125,-11.425,-17.925,2.875,-11.375], // Window jamb
  [-18.075,1.125,-9.158333333333333,-17.925,2.875,-9.108333333333334], // Window jamb
  [-18.075,1.125,-6.891666666666666,-17.925,2.875,-6.841666666666667], // Window jamb
  [-18.075,1.125,-4.625,-17.925,2.875,-4.574999999999999], // Window jamb
  [-18.02,2.508,-11.372,-17.98,2.872,-9.161333333333333], // Fixed window transom
  [-17.969,1.1310000000000002,-10.285666666666668,-17.935,2.449,-9.161333333333333], // Fixed window sash
  [-18.02,2.508,-9.105333333333334,-17.98,2.872,-6.894666666666667], // Fixed window transom
  [-17.969,1.1310000000000002,-8.019,-17.935,2.449,-6.894666666666667], // Fixed window sash
  [-18.02,2.508,-6.838666666666666,-17.98,2.872,-4.627999999999999], // Fixed window transom
  [-17.969,1.1310000000000002,-5.752333333333333,-17.935,2.449,-4.627999999999998], // Fixed window sash
  [-30.075,1.0250000000000001,-19.55,-29.925,1.075,-12.45], // Window horizontal frame
  [-30.075,2.875,-19.55,-29.925,2.925,-12.45], // Window horizontal frame
  [-30.075,2.455,-19.55,-29.925,2.505,-12.45], // Window horizontal frame
  [-30.075,1.0750000000000002,-12.525,-29.925,2.875,-12.475], // Window jamb
  [-30.075,1.0750000000000002,-14.858333333333334,-29.925,2.875,-14.808333333333334], // Window jamb
  [-30.075,1.0750000000000002,-17.191666666666666,-29.925,2.875,-17.141666666666666], // Window jamb
  [-30.075,1.0750000000000002,-19.525,-29.925,2.875,-19.475], // Window jamb
  [-30.02,2.508,-14.805333333333333,-29.98,2.872,-12.528], // Fixed window transom
  [-30.065,1.081,-14.805333333333333,-30.031,2.449,-13.647666666666666], // Fixed window sash
  [-30.02,2.508,-17.138666666666666,-29.98,2.872,-14.861333333333333], // Fixed window transom
  [-30.065,1.081,-17.138666666666666,-30.031,2.449,-15.981], // Fixed window sash
  [-30.02,2.508,-19.472,-29.98,2.872,-17.194666666666667], // Fixed window transom
  [-30.065,1.081,-19.472,-30.031,2.449,-18.314333333333334], // Fixed window sash
  [-21.075,1.225,-19.5,-20.925,1.275,-14.350000000000001], // Window horizontal frame
  [-21.075,2.875,-19.5,-20.925,2.925,-14.350000000000001], // Window horizontal frame
  [-21.075,2.455,-19.5,-20.925,2.505,-14.350000000000001], // Window horizontal frame
  [-21.075,1.275,-19.475,-20.925,2.875,-19.425], // Window jamb
  [-21.075,1.275,-16.95,-20.925,2.875,-16.900000000000002], // Window jamb
  [-21.075,1.275,-14.425,-20.925,2.875,-14.375000000000002], // Window jamb
  [-21.02,2.508,-19.422,-20.98,2.872,-16.953], // Fixed window transom
  [-20.969,1.2810000000000001,-18.206500000000002,-20.935,2.449,-16.953], // Fixed window sash
  [-21.02,2.508,-16.897000000000002,-20.98,2.872,-14.428], // Fixed window transom
  [-20.969,1.2810000000000001,-15.681500000000002,-20.935,2.449,-14.428], // Fixed window sash
  [-18.075,1.0750000000000002,-19.45,-17.925,1.125,-12.55], // Window horizontal frame
  [-18.075,2.875,-19.45,-17.925,2.925,-12.55], // Window horizontal frame
  [-18.075,2.455,-19.45,-17.925,2.505,-12.55], // Window horizontal frame
  [-18.075,1.125,-19.425,-17.925,2.875,-19.375], // Window jamb
  [-18.075,1.125,-17.15833333333333,-17.925,2.875,-17.108333333333334], // Window jamb
  [-18.075,1.125,-14.891666666666667,-17.925,2.875,-14.841666666666667], // Window jamb
  [-18.075,1.125,-12.625,-17.925,2.875,-12.575000000000001], // Window jamb
  [-18.02,2.508,-19.372,-17.98,2.872,-17.161333333333335], // Fixed window transom
  [-17.969,1.1310000000000002,-18.285666666666668,-17.935,2.449,-17.161333333333335], // Fixed window sash
  [-18.02,2.508,-17.105333333333334,-17.98,2.872,-14.894666666666668], // Fixed window transom
  [-17.969,1.1310000000000002,-16.019,-17.935,2.449,-14.894666666666668], // Fixed window sash
  [-18.02,2.508,-14.838666666666667,-17.98,2.872,-12.628], // Fixed window transom
  [-17.969,1.1310000000000002,-13.752333333333334,-17.935,2.449,-12.628], // Fixed window sash
  [-30.075,1.2750000000000001,-23.55,-29.925,1.325,-20.45], // Window horizontal frame
  [-30.075,2.875,-23.55,-29.925,2.925,-20.45], // Window horizontal frame
  [-30.075,2.455,-23.55,-29.925,2.505,-20.45], // Window horizontal frame
  [-30.075,1.3250000000000002,-20.525,-29.925,2.875,-20.475], // Window jamb
  [-30.075,1.3250000000000002,-22.025,-29.925,2.875,-21.975], // Window jamb
  [-30.075,1.3250000000000002,-23.525,-29.925,2.875,-23.475], // Window jamb
  [-30.02,2.508,-21.972,-29.98,2.872,-20.528], // Fixed window transom
  [-30.065,1.331,-21.972,-30.031,2.449,-21.231], // Fixed window sash
  [-30.02,2.508,-23.472,-29.98,2.872,-22.028], // Fixed window transom
  [-30.065,1.331,-23.472,-30.031,2.449,-22.731], // Fixed window sash
  [-30.075,1.2750000000000001,-27.55,-29.925,1.325,-24.45], // Window horizontal frame
  [-30.075,2.875,-27.55,-29.925,2.925,-24.45], // Window horizontal frame
  [-30.075,2.455,-27.55,-29.925,2.505,-24.45], // Window horizontal frame
  [-30.075,1.3250000000000002,-24.525,-29.925,2.875,-24.475], // Window jamb
  [-30.075,1.3250000000000002,-26.025,-29.925,2.875,-25.975], // Window jamb
  [-30.075,1.3250000000000002,-27.525,-29.925,2.875,-27.475], // Window jamb
  [-30.02,2.508,-25.972,-29.98,2.872,-24.528], // Fixed window transom
  [-30.065,1.331,-25.972,-30.031,2.449,-25.231], // Fixed window sash
  [-30.02,2.508,-27.472,-29.98,2.872,-26.028], // Fixed window transom
  [-30.065,1.331,-27.472,-30.031,2.449,-26.731], // Fixed window sash
  [-20.650000000000002,1.0750000000000002,-28.075,-18.55,1.125,-27.925], // Window horizontal frame
  [-20.650000000000002,2.875,-28.075,-18.55,2.925,-27.925], // Window horizontal frame
  [-20.650000000000002,2.455,-28.075,-18.55,2.505,-27.925], // Window horizontal frame
  [-20.625,1.125,-28.075,-20.575000000000003,2.875,-27.925], // Window jamb
  [-18.625,1.125,-28.075,-18.575000000000003,2.875,-27.925], // Window jamb
  [-20.572000000000003,2.508,-28.02,-18.628,2.872,-27.98], // Fixed window transom
  [-19.619,1.1310000000000002,-28.065,-18.628,2.449,-28.031], // Fixed window sash
  [-30.075,4.625,-11.55,-29.925,4.675000000000001,-4.45], // Window horizontal frame
  [-30.075,6.475,-11.55,-29.925,6.525,-4.45], // Window horizontal frame
  [-30.075,6.055,-11.55,-29.925,6.105,-4.45], // Window horizontal frame
  [-30.075,4.675000000000001,-4.525,-29.925,6.475,-4.475], // Window jamb
  [-30.075,4.675000000000001,-6.858333333333333,-29.925,6.475,-6.808333333333334], // Window jamb
  [-30.075,4.675000000000001,-9.191666666666666,-29.925,6.475,-9.141666666666667], // Window jamb
  [-30.075,4.675000000000001,-11.525,-29.925,6.475,-11.475], // Window jamb
  [-30.02,6.1080000000000005,-6.8053333333333335,-29.98,6.4719999999999995,-4.5280000000000005], // Fixed window transom
  [-30.065,4.681,-6.8053333333333335,-30.031,6.0489999999999995,-5.647666666666667], // Fixed window sash
  [-30.02,6.1080000000000005,-9.138666666666667,-29.98,6.4719999999999995,-6.8613333333333335], // Fixed window transom
  [-30.065,4.681,-9.138666666666667,-30.031,6.0489999999999995,-7.981], // Fixed window sash
  [-30.02,6.1080000000000005,-11.472000000000001,-29.98,6.4719999999999995,-9.194666666666667], // Fixed window transom
  [-30.065,4.681,-11.472000000000001,-30.031,6.0489999999999995,-10.314333333333334], // Fixed window sash
  [-21.075,4.824999999999999,-11.5,-20.925,4.875,-6.350000000000001], // Window horizontal frame
  [-21.075,6.475,-11.5,-20.925,6.525,-6.350000000000001], // Window horizontal frame
  [-21.075,6.055,-11.5,-20.925,6.105,-6.350000000000001], // Window horizontal frame
  [-21.075,4.875,-11.475,-20.925,6.475,-11.425], // Window jamb
  [-21.075,4.875,-8.950000000000001,-20.925,6.475,-8.9], // Window jamb
  [-21.075,4.875,-6.425000000000001,-20.925,6.475,-6.375000000000002], // Window jamb
  [-21.02,6.1080000000000005,-11.422,-20.98,6.4719999999999995,-8.953000000000001], // Fixed window transom
  [-20.969,4.880999999999999,-10.2065,-20.935,6.0489999999999995,-8.953000000000001], // Fixed window sash
  [-21.02,6.1080000000000005,-8.897,-20.98,6.4719999999999995,-6.428000000000001], // Fixed window transom
  [-20.969,4.880999999999999,-7.6815000000000015,-20.935,6.0489999999999995,-6.428000000000001], // Fixed window sash
  [-18.075,4.675,-11.45,-17.925,4.7250000000000005,-4.55], // Window horizontal frame
  [-18.075,6.475,-11.45,-17.925,6.525,-4.55], // Window horizontal frame
  [-18.075,6.055,-11.45,-17.925,6.105,-4.55], // Window horizontal frame
  [-18.075,4.7250000000000005,-11.425,-17.925,6.475,-11.375], // Window jamb
  [-18.075,4.7250000000000005,-9.158333333333333,-17.925,6.475,-9.108333333333334], // Window jamb
  [-18.075,4.7250000000000005,-6.891666666666666,-17.925,6.475,-6.841666666666667], // Window jamb
  [-18.075,4.7250000000000005,-4.625,-17.925,6.475,-4.574999999999999], // Window jamb
  [-18.02,6.1080000000000005,-11.372,-17.98,6.4719999999999995,-9.161333333333333], // Fixed window transom
  [-17.969,4.731,-10.285666666666668,-17.935,6.0489999999999995,-9.161333333333333], // Fixed window sash
  [-18.02,6.1080000000000005,-9.105333333333334,-17.98,6.4719999999999995,-6.894666666666667], // Fixed window transom
  [-17.969,4.731,-8.019,-17.935,6.0489999999999995,-6.894666666666667], // Fixed window sash
  [-18.02,6.1080000000000005,-6.838666666666666,-17.98,6.4719999999999995,-4.627999999999999], // Fixed window transom
  [-17.969,4.731,-5.752333333333333,-17.935,6.0489999999999995,-4.627999999999998], // Fixed window sash
  [-30.075,4.625,-19.55,-29.925,4.675000000000001,-12.45], // Window horizontal frame
  [-30.075,6.475,-19.55,-29.925,6.525,-12.45], // Window horizontal frame
  [-30.075,6.055,-19.55,-29.925,6.105,-12.45], // Window horizontal frame
  [-30.075,4.675000000000001,-12.525,-29.925,6.475,-12.475], // Window jamb
  [-30.075,4.675000000000001,-14.858333333333334,-29.925,6.475,-14.808333333333334], // Window jamb
  [-30.075,4.675000000000001,-17.191666666666666,-29.925,6.475,-17.141666666666666], // Window jamb
  [-30.075,4.675000000000001,-19.525,-29.925,6.475,-19.475], // Window jamb
  [-30.02,6.1080000000000005,-14.805333333333333,-29.98,6.4719999999999995,-12.528], // Fixed window transom
  [-30.065,4.681,-14.805333333333333,-30.031,6.0489999999999995,-13.647666666666666], // Fixed window sash
  [-30.02,6.1080000000000005,-17.138666666666666,-29.98,6.4719999999999995,-14.861333333333333], // Fixed window transom
  [-30.065,4.681,-17.138666666666666,-30.031,6.0489999999999995,-15.981], // Fixed window sash
  [-30.02,6.1080000000000005,-19.472,-29.98,6.4719999999999995,-17.194666666666667], // Fixed window transom
  [-30.065,4.681,-19.472,-30.031,6.0489999999999995,-18.314333333333334], // Fixed window sash
  [-21.075,4.824999999999999,-19.5,-20.925,4.875,-14.350000000000001], // Window horizontal frame
  [-21.075,6.475,-19.5,-20.925,6.525,-14.350000000000001], // Window horizontal frame
  [-21.075,6.055,-19.5,-20.925,6.105,-14.350000000000001], // Window horizontal frame
  [-21.075,4.875,-19.475,-20.925,6.475,-19.425], // Window jamb
  [-21.075,4.875,-16.95,-20.925,6.475,-16.900000000000002], // Window jamb
  [-21.075,4.875,-14.425,-20.925,6.475,-14.375000000000002], // Window jamb
  [-21.02,6.1080000000000005,-19.422,-20.98,6.4719999999999995,-16.953], // Fixed window transom
  [-20.969,4.880999999999999,-18.206500000000002,-20.935,6.0489999999999995,-16.953], // Fixed window sash
  [-21.02,6.1080000000000005,-16.897000000000002,-20.98,6.4719999999999995,-14.428], // Fixed window transom
  [-20.969,4.880999999999999,-15.681500000000002,-20.935,6.0489999999999995,-14.428], // Fixed window sash
  [-18.075,4.675,-19.45,-17.925,4.7250000000000005,-12.55], // Window horizontal frame
  [-18.075,6.475,-19.45,-17.925,6.525,-12.55], // Window horizontal frame
  [-18.075,6.055,-19.45,-17.925,6.105,-12.55], // Window horizontal frame
  [-18.075,4.7250000000000005,-19.425,-17.925,6.475,-19.375], // Window jamb
  [-18.075,4.7250000000000005,-17.15833333333333,-17.925,6.475,-17.108333333333334], // Window jamb
  [-18.075,4.7250000000000005,-14.891666666666667,-17.925,6.475,-14.841666666666667], // Window jamb
  [-18.075,4.7250000000000005,-12.625,-17.925,6.475,-12.575000000000001], // Window jamb
  [-18.02,6.1080000000000005,-19.372,-17.98,6.4719999999999995,-17.161333333333335], // Fixed window transom
  [-17.969,4.731,-18.285666666666668,-17.935,6.0489999999999995,-17.161333333333335], // Fixed window sash
  [-18.02,6.1080000000000005,-17.105333333333334,-17.98,6.4719999999999995,-14.894666666666668], // Fixed window transom
  [-17.969,4.731,-16.019,-17.935,6.0489999999999995,-14.894666666666668], // Fixed window sash
  [-18.02,6.1080000000000005,-14.838666666666667,-17.98,6.4719999999999995,-12.628], // Fixed window transom
  [-17.969,4.731,-13.752333333333334,-17.935,6.0489999999999995,-12.628], // Fixed window sash
  [-30.075,4.875,-23.55,-29.925,4.925000000000001,-20.45], // Window horizontal frame
  [-30.075,6.475,-23.55,-29.925,6.525,-20.45], // Window horizontal frame
  [-30.075,6.055,-23.55,-29.925,6.105,-20.45], // Window horizontal frame
  [-30.075,4.925000000000001,-20.525,-29.925,6.475,-20.475], // Window jamb
  [-30.075,4.925000000000001,-22.025,-29.925,6.475,-21.975], // Window jamb
  [-30.075,4.925000000000001,-23.525,-29.925,6.475,-23.475], // Window jamb
  [-30.02,6.1080000000000005,-21.972,-29.98,6.4719999999999995,-20.528], // Fixed window transom
  [-30.065,4.931,-21.972,-30.031,6.0489999999999995,-21.231], // Fixed window sash
  [-30.02,6.1080000000000005,-23.472,-29.98,6.4719999999999995,-22.028], // Fixed window transom
  [-30.065,4.931,-23.472,-30.031,6.0489999999999995,-22.731], // Fixed window sash
  [-30.075,4.875,-27.55,-29.925,4.925000000000001,-24.45], // Window horizontal frame
  [-30.075,6.475,-27.55,-29.925,6.525,-24.45], // Window horizontal frame
  [-30.075,6.055,-27.55,-29.925,6.105,-24.45], // Window horizontal frame
  [-30.075,4.925000000000001,-24.525,-29.925,6.475,-24.475], // Window jamb
  [-30.075,4.925000000000001,-26.025,-29.925,6.475,-25.975], // Window jamb
  [-30.075,4.925000000000001,-27.525,-29.925,6.475,-27.475], // Window jamb
  [-30.02,6.1080000000000005,-25.972,-29.98,6.4719999999999995,-24.528], // Fixed window transom
  [-30.065,4.931,-25.972,-30.031,6.0489999999999995,-25.231], // Fixed window sash
  [-30.02,6.1080000000000005,-27.472,-29.98,6.4719999999999995,-26.028], // Fixed window transom
  [-30.065,4.931,-27.472,-30.031,6.0489999999999995,-26.731], // Fixed window sash
  [-18.075,4.675,-27.45,-17.925,4.7250000000000005,-20.55], // Window horizontal frame
  [-18.075,6.475,-27.45,-17.925,6.525,-20.55], // Window horizontal frame
  [-18.075,6.055,-27.45,-17.925,6.105,-20.55], // Window horizontal frame
  [-18.075,4.7250000000000005,-27.424999999999997,-17.925,6.475,-27.375], // Window jamb
  [-18.075,4.7250000000000005,-25.15833333333333,-17.925,6.475,-25.108333333333334], // Window jamb
  [-18.075,4.7250000000000005,-22.891666666666666,-17.925,6.475,-22.84166666666667], // Window jamb
  [-18.075,4.7250000000000005,-20.625,-17.925,6.475,-20.575000000000003], // Window jamb
  [-18.02,6.1080000000000005,-27.372,-17.98,6.4719999999999995,-25.16133333333333], // Fixed window transom
  [-17.969,4.731,-26.285666666666664,-17.935,6.0489999999999995,-25.16133333333333], // Fixed window sash
  [-18.02,6.1080000000000005,-25.105333333333334,-17.98,6.4719999999999995,-22.894666666666666], // Fixed window transom
  [-17.969,4.731,-24.019,-17.935,6.0489999999999995,-22.894666666666666], // Fixed window sash
  [-18.02,6.1080000000000005,-22.83866666666667,-17.98,6.4719999999999995,-20.628], // Fixed window transom
  [-17.969,4.731,-21.752333333333333,-17.935,6.0489999999999995,-20.628], // Fixed window sash
  [-20.650000000000002,4.675,-28.075,-18.55,4.7250000000000005,-27.925], // Window horizontal frame
  [-20.650000000000002,6.475,-28.075,-18.55,6.525,-27.925], // Window horizontal frame
  [-20.650000000000002,6.055,-28.075,-18.55,6.105,-27.925], // Window horizontal frame
  [-20.625,4.7250000000000005,-28.075,-20.575000000000003,6.475,-27.925], // Window jamb
  [-18.625,4.7250000000000005,-28.075,-18.575000000000003,6.475,-27.925], // Window jamb
  [-20.572000000000003,6.1080000000000005,-28.02,-18.628,6.4719999999999995,-27.98], // Fixed window transom
  [-19.619,4.731,-28.065,-18.628,6.0489999999999995,-28.031], // Fixed window sash
  [-30.075,8.225,-11.55,-29.925,8.275,-4.45], // Window horizontal frame
  [-30.075,10.075,-11.55,-29.925,10.125,-4.45], // Window horizontal frame
  [-30.075,9.655,-11.55,-29.925,9.705,-4.45], // Window horizontal frame
  [-30.075,8.275,-4.525,-29.925,10.075,-4.475], // Window jamb
  [-30.075,8.275,-6.858333333333333,-29.925,10.075,-6.808333333333334], // Window jamb
  [-30.075,8.275,-9.191666666666666,-29.925,10.075,-9.141666666666667], // Window jamb
  [-30.075,8.275,-11.525,-29.925,10.075,-11.475], // Window jamb
  [-30.02,9.708,-6.8053333333333335,-29.98,10.072,-4.5280000000000005], // Fixed window transom
  [-30.065,8.281,-6.8053333333333335,-30.031,9.649,-5.647666666666667], // Fixed window sash
  [-30.02,9.708,-9.138666666666667,-29.98,10.072,-6.8613333333333335], // Fixed window transom
  [-30.065,8.281,-9.138666666666667,-30.031,9.649,-7.981], // Fixed window sash
  [-30.02,9.708,-11.472000000000001,-29.98,10.072,-9.194666666666667], // Fixed window transom
  [-30.065,8.281,-11.472000000000001,-30.031,9.649,-10.314333333333334], // Fixed window sash
  [-21.075,8.424999999999999,-11.5,-20.925,8.475,-6.350000000000001], // Window horizontal frame
  [-21.075,10.075,-11.5,-20.925,10.125,-6.350000000000001], // Window horizontal frame
  [-21.075,9.655,-11.5,-20.925,9.705,-6.350000000000001], // Window horizontal frame
  [-21.075,8.475,-11.475,-20.925,10.075,-11.425], // Window jamb
  [-21.075,8.475,-8.950000000000001,-20.925,10.075,-8.9], // Window jamb
  [-21.075,8.475,-6.425000000000001,-20.925,10.075,-6.375000000000002], // Window jamb
  [-21.02,9.708,-11.422,-20.98,10.072,-8.953000000000001], // Fixed window transom
  [-20.969,8.481,-10.2065,-20.935,9.649,-8.953000000000001], // Fixed window sash
  [-21.02,9.708,-8.897,-20.98,10.072,-6.428000000000001], // Fixed window transom
  [-20.969,8.481,-7.6815000000000015,-20.935,9.649,-6.428000000000001], // Fixed window sash
  [-18.075,8.275,-11.45,-17.925,8.325000000000001,-4.55], // Window horizontal frame
  [-18.075,10.075,-11.45,-17.925,10.125,-4.55], // Window horizontal frame
  [-18.075,9.655,-11.45,-17.925,9.705,-4.55], // Window horizontal frame
  [-18.075,8.325000000000001,-11.425,-17.925,10.075,-11.375], // Window jamb
  [-18.075,8.325000000000001,-9.158333333333333,-17.925,10.075,-9.108333333333334], // Window jamb
  [-18.075,8.325000000000001,-6.891666666666666,-17.925,10.075,-6.841666666666667], // Window jamb
  [-18.075,8.325000000000001,-4.625,-17.925,10.075,-4.574999999999999], // Window jamb
  [-18.02,9.708,-11.372,-17.98,10.072,-9.161333333333333], // Fixed window transom
  [-17.969,8.331000000000001,-10.285666666666668,-17.935,9.649,-9.161333333333333], // Fixed window sash
  [-18.02,9.708,-9.105333333333334,-17.98,10.072,-6.894666666666667], // Fixed window transom
  [-17.969,8.331000000000001,-8.019,-17.935,9.649,-6.894666666666667], // Fixed window sash
  [-18.02,9.708,-6.838666666666666,-17.98,10.072,-4.627999999999999], // Fixed window transom
  [-17.969,8.331000000000001,-5.752333333333333,-17.935,9.649,-4.627999999999998], // Fixed window sash
  [-30.075,8.225,-19.55,-29.925,8.275,-12.45], // Window horizontal frame
  [-30.075,10.075,-19.55,-29.925,10.125,-12.45], // Window horizontal frame
  [-30.075,9.655,-19.55,-29.925,9.705,-12.45], // Window horizontal frame
  [-30.075,8.275,-12.525,-29.925,10.075,-12.475], // Window jamb
  [-30.075,8.275,-14.858333333333334,-29.925,10.075,-14.808333333333334], // Window jamb
  [-30.075,8.275,-17.191666666666666,-29.925,10.075,-17.141666666666666], // Window jamb
  [-30.075,8.275,-19.525,-29.925,10.075,-19.475], // Window jamb
  [-30.02,9.708,-14.805333333333333,-29.98,10.072,-12.528], // Fixed window transom
  [-30.065,8.281,-14.805333333333333,-30.031,9.649,-13.647666666666666], // Fixed window sash
  [-30.02,9.708,-17.138666666666666,-29.98,10.072,-14.861333333333333], // Fixed window transom
  [-30.065,8.281,-17.138666666666666,-30.031,9.649,-15.981], // Fixed window sash
  [-30.02,9.708,-19.472,-29.98,10.072,-17.194666666666667], // Fixed window transom
  [-30.065,8.281,-19.472,-30.031,9.649,-18.314333333333334], // Fixed window sash
  [-21.075,8.424999999999999,-19.5,-20.925,8.475,-14.350000000000001], // Window horizontal frame
  [-21.075,10.075,-19.5,-20.925,10.125,-14.350000000000001], // Window horizontal frame
  [-21.075,9.655,-19.5,-20.925,9.705,-14.350000000000001], // Window horizontal frame
  [-21.075,8.475,-19.475,-20.925,10.075,-19.425], // Window jamb
  [-21.075,8.475,-16.95,-20.925,10.075,-16.900000000000002], // Window jamb
  [-21.075,8.475,-14.425,-20.925,10.075,-14.375000000000002], // Window jamb
  [-21.02,9.708,-19.422,-20.98,10.072,-16.953], // Fixed window transom
  [-20.969,8.481,-18.206500000000002,-20.935,9.649,-16.953], // Fixed window sash
  [-21.02,9.708,-16.897000000000002,-20.98,10.072,-14.428], // Fixed window transom
  [-20.969,8.481,-15.681500000000002,-20.935,9.649,-14.428], // Fixed window sash
  [-18.075,8.275,-19.45,-17.925,8.325000000000001,-12.55], // Window horizontal frame
  [-18.075,10.075,-19.45,-17.925,10.125,-12.55], // Window horizontal frame
  [-18.075,9.655,-19.45,-17.925,9.705,-12.55], // Window horizontal frame
  [-18.075,8.325000000000001,-19.425,-17.925,10.075,-19.375], // Window jamb
  [-18.075,8.325000000000001,-17.15833333333333,-17.925,10.075,-17.108333333333334], // Window jamb
  [-18.075,8.325000000000001,-14.891666666666667,-17.925,10.075,-14.841666666666667], // Window jamb
  [-18.075,8.325000000000001,-12.625,-17.925,10.075,-12.575000000000001], // Window jamb
  [-18.02,9.708,-19.372,-17.98,10.072,-17.161333333333335], // Fixed window transom
  [-17.969,8.331000000000001,-18.285666666666668,-17.935,9.649,-17.161333333333335], // Fixed window sash
  [-18.02,9.708,-17.105333333333334,-17.98,10.072,-14.894666666666668], // Fixed window transom
  [-17.969,8.331000000000001,-16.019,-17.935,9.649,-14.894666666666668], // Fixed window sash
  [-18.02,9.708,-14.838666666666667,-17.98,10.072,-12.628], // Fixed window transom
  [-17.969,8.331000000000001,-13.752333333333334,-17.935,9.649,-12.628], // Fixed window sash
  [-30.075,8.475,-23.55,-29.925,8.525,-20.45], // Window horizontal frame
  [-30.075,10.075,-23.55,-29.925,10.125,-20.45], // Window horizontal frame
  [-30.075,9.655,-23.55,-29.925,9.705,-20.45], // Window horizontal frame
  [-30.075,8.525,-20.525,-29.925,10.075,-20.475], // Window jamb
  [-30.075,8.525,-22.025,-29.925,10.075,-21.975], // Window jamb
  [-30.075,8.525,-23.525,-29.925,10.075,-23.475], // Window jamb
  [-30.02,9.708,-21.972,-29.98,10.072,-20.528], // Fixed window transom
  [-30.065,8.531,-21.972,-30.031,9.649,-21.231], // Fixed window sash
  [-30.02,9.708,-23.472,-29.98,10.072,-22.028], // Fixed window transom
  [-30.065,8.531,-23.472,-30.031,9.649,-22.731], // Fixed window sash
  [-30.075,8.475,-27.55,-29.925,8.525,-24.45], // Window horizontal frame
  [-30.075,10.075,-27.55,-29.925,10.125,-24.45], // Window horizontal frame
  [-30.075,9.655,-27.55,-29.925,9.705,-24.45], // Window horizontal frame
  [-30.075,8.525,-24.525,-29.925,10.075,-24.475], // Window jamb
  [-30.075,8.525,-26.025,-29.925,10.075,-25.975], // Window jamb
  [-30.075,8.525,-27.525,-29.925,10.075,-27.475], // Window jamb
  [-30.02,9.708,-25.972,-29.98,10.072,-24.528], // Fixed window transom
  [-30.065,8.531,-25.972,-30.031,9.649,-25.231], // Fixed window sash
  [-30.02,9.708,-27.472,-29.98,10.072,-26.028], // Fixed window transom
  [-30.065,8.531,-27.472,-30.031,9.649,-26.731], // Fixed window sash
  [-18.075,8.275,-27.45,-17.925,8.325000000000001,-20.55], // Window horizontal frame
  [-18.075,10.075,-27.45,-17.925,10.125,-20.55], // Window horizontal frame
  [-18.075,9.655,-27.45,-17.925,9.705,-20.55], // Window horizontal frame
  [-18.075,8.325000000000001,-27.424999999999997,-17.925,10.075,-27.375], // Window jamb
  [-18.075,8.325000000000001,-25.15833333333333,-17.925,10.075,-25.108333333333334], // Window jamb
  [-18.075,8.325000000000001,-22.891666666666666,-17.925,10.075,-22.84166666666667], // Window jamb
  [-18.075,8.325000000000001,-20.625,-17.925,10.075,-20.575000000000003], // Window jamb
  [-18.02,9.708,-27.372,-17.98,10.072,-25.16133333333333], // Fixed window transom
  [-17.969,8.331000000000001,-26.285666666666664,-17.935,9.649,-25.16133333333333], // Fixed window sash
  [-18.02,9.708,-25.105333333333334,-17.98,10.072,-22.894666666666666], // Fixed window transom
  [-17.969,8.331000000000001,-24.019,-17.935,9.649,-22.894666666666666], // Fixed window sash
  [-18.02,9.708,-22.83866666666667,-17.98,10.072,-20.628], // Fixed window transom
  [-17.969,8.331000000000001,-21.752333333333333,-17.935,9.649,-20.628], // Fixed window sash
  [-20.650000000000002,8.275,-28.075,-18.55,8.325000000000001,-27.925], // Window horizontal frame
  [-20.650000000000002,10.075,-28.075,-18.55,10.125,-27.925], // Window horizontal frame
  [-20.650000000000002,9.655,-28.075,-18.55,9.705,-27.925], // Window horizontal frame
  [-20.625,8.325000000000001,-28.075,-20.575000000000003,10.075,-27.925], // Window jamb
  [-18.625,8.325000000000001,-28.075,-18.575000000000003,10.075,-27.925], // Window jamb
  [-20.572000000000003,9.708,-28.02,-18.628,10.072,-27.98], // Fixed window transom
  [-19.619,8.331000000000001,-28.065,-18.628,9.649,-28.031], // Fixed window sash
  [-30.075,0.975,0.24999999999999978,-29.925,1.025,3.6500000000000004], // Window horizontal frame
  [-30.075,2.825,0.24999999999999978,-29.925,2.875,3.6500000000000004], // Window horizontal frame
  [-30.075,2.4050000000000002,0.24999999999999978,-29.925,2.455,3.6500000000000004], // Window horizontal frame
  [-30.075,1.025,3.575,-29.925,2.825,3.625], // Window jamb
  [-30.075,1.025,1.925,-29.925,2.825,1.9749999999999999], // Window jamb
  [-30.075,1.025,0.2749999999999999,-29.925,2.825,0.32499999999999973], // Window jamb
  [-30.02,2.458,1.978,-29.98,2.822,3.572], // Fixed window transom
  [-30.065,1.0310000000000001,1.978,-30.031,2.399,2.794], // Fixed window sash
  [-30.02,2.458,0.32800000000000007,-29.98,2.822,1.9220000000000002], // Fixed window transom
  [-30.065,1.0310000000000001,0.32800000000000007,-30.031,2.399,1.1440000000000001], // Fixed window sash
  [-29.45,1.0750000000000002,7.925,-24.55,1.125,8.075000000000001], // Window horizontal frame
  [-29.45,2.825,7.925,-24.55,2.875,8.075000000000001], // Window horizontal frame
  [-29.45,2.4050000000000002,7.925,-24.55,2.455,8.075000000000001], // Window horizontal frame
  [-24.625,1.125,7.925000000000001,-24.575000000000003,2.825,8.075000000000001], // Window jamb
  [-27.025,1.125,7.925,-26.975,2.825,8.075], // Window jamb
  [-29.424999999999997,1.125,7.925,-29.375,2.825,8.075], // Window jamb
  [-26.972,2.458,7.98,-24.628,2.822,8.02], // Fixed window transom
  [-26.972,1.1310000000000002,8.031,-25.781000000000002,2.399,8.065], // Fixed window sash
  [-29.372,2.458,7.9799999999999995,-27.028,2.822,8.02], // Fixed window transom
  [-29.372,1.1310000000000002,8.031,-28.181,2.399,8.065], // Fixed window sash
  [-30.075,4.574999999999999,0.24999999999999978,-29.925,4.625,3.6500000000000004], // Window horizontal frame
  [-30.075,6.425000000000001,0.24999999999999978,-29.925,6.475,3.6500000000000004], // Window horizontal frame
  [-30.075,6.005000000000001,0.24999999999999978,-29.925,6.055,3.6500000000000004], // Window horizontal frame
  [-30.075,4.625,3.575,-29.925,6.425000000000001,3.625], // Window jamb
  [-30.075,4.625,1.925,-29.925,6.425000000000001,1.9749999999999999], // Window jamb
  [-30.075,4.625,0.2749999999999999,-29.925,6.425000000000001,0.32499999999999973], // Window jamb
  [-30.02,6.058,1.978,-29.98,6.422000000000001,3.572], // Fixed window transom
  [-30.065,4.630999999999999,1.978,-30.031,5.9990000000000006,2.794], // Fixed window sash
  [-30.02,6.058,0.32800000000000007,-29.98,6.422000000000001,1.9220000000000002], // Fixed window transom
  [-30.065,4.630999999999999,0.32800000000000007,-30.031,5.9990000000000006,1.1440000000000001], // Fixed window sash
  [-29.45,4.675,7.925,-24.55,4.7250000000000005,8.075000000000001], // Window horizontal frame
  [-29.45,6.425000000000001,7.925,-24.55,6.475,8.075000000000001], // Window horizontal frame
  [-29.45,6.005000000000001,7.925,-24.55,6.055,8.075000000000001], // Window horizontal frame
  [-24.625,4.7250000000000005,7.925000000000001,-24.575000000000003,6.425000000000001,8.075000000000001], // Window jamb
  [-27.025,4.7250000000000005,7.925,-26.975,6.425000000000001,8.075], // Window jamb
  [-29.424999999999997,4.7250000000000005,7.925,-29.375,6.425000000000001,8.075], // Window jamb
  [-26.972,6.058,7.98,-24.628,6.422000000000001,8.02], // Fixed window transom
  [-26.972,4.731,8.031,-25.781000000000002,5.9990000000000006,8.065], // Fixed window sash
  [-29.372,6.058,7.9799999999999995,-27.028,6.422000000000001,8.02], // Fixed window transom
  [-29.372,4.731,8.031,-28.181,5.9990000000000006,8.065], // Fixed window sash
  [-30.075,8.174999999999999,0.24999999999999978,-29.925,8.225,3.6500000000000004], // Window horizontal frame
  [-30.075,10.025,0.24999999999999978,-29.925,10.075000000000001,3.6500000000000004], // Window horizontal frame
  [-30.075,9.605,0.24999999999999978,-29.925,9.655000000000001,3.6500000000000004], // Window horizontal frame
  [-30.075,8.225,3.575,-29.925,10.025,3.625], // Window jamb
  [-30.075,8.225,1.925,-29.925,10.025,1.9749999999999999], // Window jamb
  [-30.075,8.225,0.2749999999999999,-29.925,10.025,0.32499999999999973], // Window jamb
  [-30.02,9.658000000000001,1.978,-29.98,10.022,3.572], // Fixed window transom
  [-30.065,8.231,1.978,-30.031,9.599,2.794], // Fixed window sash
  [-30.02,9.658000000000001,0.32800000000000007,-29.98,10.022,1.9220000000000002], // Fixed window transom
  [-30.065,8.231,0.32800000000000007,-30.031,9.599,1.1440000000000001], // Fixed window sash
  [-29.45,8.275,7.925,-24.55,8.325000000000001,8.075000000000001], // Window horizontal frame
  [-29.45,10.025,7.925,-24.55,10.075000000000001,8.075000000000001], // Window horizontal frame
  [-29.45,9.605,7.925,-24.55,9.655000000000001,8.075000000000001], // Window horizontal frame
  [-24.625,8.325000000000001,7.925000000000001,-24.575000000000003,10.025,8.075000000000001], // Window jamb
  [-27.025,8.325000000000001,7.925,-26.975,10.025,8.075], // Window jamb
  [-29.424999999999997,8.325000000000001,7.925,-29.375,10.025,8.075], // Window jamb
  [-26.972,9.658000000000001,7.98,-24.628,10.022,8.02], // Fixed window transom
  [-26.972,8.331000000000001,8.031,-25.781000000000002,9.599,8.065], // Fixed window sash
  [-29.372,9.658000000000001,7.9799999999999995,-27.028,10.022,8.02], // Fixed window transom
  [-29.372,8.331000000000001,8.031,-28.181,9.599,8.065], // Fixed window sash
  [-30.075,11.775,0.24999999999999978,-29.925,11.825000000000001,3.6500000000000004], // Window horizontal frame
  [-30.075,13.625,0.24999999999999978,-29.925,13.675,3.6500000000000004], // Window horizontal frame
  [-30.075,13.205,0.24999999999999978,-29.925,13.255,3.6500000000000004], // Window horizontal frame
  [-30.075,11.825000000000001,3.575,-29.925,13.625,3.625], // Window jamb
  [-30.075,11.825000000000001,1.925,-29.925,13.625,1.9749999999999999], // Window jamb
  [-30.075,11.825000000000001,0.2749999999999999,-29.925,13.625,0.32499999999999973], // Window jamb
  [-30.02,13.258000000000001,1.978,-29.98,13.622,3.572], // Fixed window transom
  [-30.065,11.831000000000001,1.978,-30.031,13.199,2.794], // Fixed window sash
  [-30.02,13.258000000000001,0.32800000000000007,-29.98,13.622,1.9220000000000002], // Fixed window transom
  [-30.065,11.831000000000001,0.32800000000000007,-30.031,13.199,1.1440000000000001], // Fixed window sash
  [-29.45,11.875,7.925,-24.55,11.925,8.075000000000001], // Window horizontal frame
  [-29.45,13.625,7.925,-24.55,13.675,8.075000000000001], // Window horizontal frame
  [-29.45,13.205,7.925,-24.55,13.255,8.075000000000001], // Window horizontal frame
  [-24.625,11.925,7.925000000000001,-24.575000000000003,13.625,8.075000000000001], // Window jamb
  [-27.025,11.925,7.925,-26.975,13.625,8.075], // Window jamb
  [-29.424999999999997,11.925,7.925,-29.375,13.625,8.075], // Window jamb
  [-26.972,13.258000000000001,7.98,-24.628,13.622,8.02], // Fixed window transom
  [-26.972,11.931000000000001,8.031,-25.781000000000002,13.199,8.065], // Fixed window sash
  [-29.372,13.258000000000001,7.9799999999999995,-27.028,13.622,8.02], // Fixed window transom
  [-29.372,11.931000000000001,8.031,-28.181,13.199,8.065], // Fixed window sash
  [29.925,0.975,0.24999999999999978,30.075,1.025,3.6500000000000004], // Window horizontal frame
  [29.925,2.825,0.24999999999999978,30.075,2.875,3.6500000000000004], // Window horizontal frame
  [29.925,2.4050000000000002,0.24999999999999978,30.075,2.455,3.6500000000000004], // Window horizontal frame
  [29.925,1.025,0.2749999999999999,30.075,2.825,0.32499999999999973], // Window jamb
  [29.925,1.025,1.925,30.075,2.825,1.9749999999999999], // Window jamb
  [29.925,1.025,3.575,30.075,2.825,3.625], // Window jamb
  [29.98,2.458,0.32799999999999985,30.02,2.822,1.922], // Fixed window transom
  [30.031,1.0310000000000001,1.1059999999999999,30.065,2.399,1.922], // Fixed window sash
  [29.98,2.458,1.9779999999999998,30.02,2.822,3.572], // Fixed window transom
  [30.031,1.0310000000000001,2.756,30.065,2.399,3.572], // Fixed window sash
  [24.55,1.0750000000000002,7.925,29.45,1.125,8.075000000000001], // Window horizontal frame
  [24.55,2.825,7.925,29.45,2.875,8.075000000000001], // Window horizontal frame
  [24.55,2.4050000000000002,7.925,29.45,2.455,8.075000000000001], // Window horizontal frame
  [29.375,1.125,7.925000000000001,29.424999999999997,2.825,8.075000000000001], // Window jamb
  [26.975,1.125,7.925,27.025,2.825,8.075], // Window jamb
  [24.575000000000003,1.125,7.925,24.625,2.825,8.075], // Window jamb
  [27.028,2.458,7.98,29.372,2.822,8.02], // Fixed window transom
  [27.028,1.1310000000000002,8.031,28.218999999999998,2.399,8.065], // Fixed window sash
  [24.628,2.458,7.9799999999999995,26.972,2.822,8.02], // Fixed window transom
  [24.628,1.1310000000000002,8.031,25.819,2.399,8.065], // Fixed window sash
  [29.925,4.574999999999999,0.24999999999999978,30.075,4.625,3.6500000000000004], // Window horizontal frame
  [29.925,6.425000000000001,0.24999999999999978,30.075,6.475,3.6500000000000004], // Window horizontal frame
  [29.925,6.005000000000001,0.24999999999999978,30.075,6.055,3.6500000000000004], // Window horizontal frame
  [29.925,4.625,0.2749999999999999,30.075,6.425000000000001,0.32499999999999973], // Window jamb
  [29.925,4.625,1.925,30.075,6.425000000000001,1.9749999999999999], // Window jamb
  [29.925,4.625,3.575,30.075,6.425000000000001,3.625], // Window jamb
  [29.98,6.058,0.32799999999999985,30.02,6.422000000000001,1.922], // Fixed window transom
  [30.031,4.630999999999999,1.1059999999999999,30.065,5.9990000000000006,1.922], // Fixed window sash
  [29.98,6.058,1.9779999999999998,30.02,6.422000000000001,3.572], // Fixed window transom
  [30.031,4.630999999999999,2.756,30.065,5.9990000000000006,3.572], // Fixed window sash
  [24.55,4.675,7.925,29.45,4.7250000000000005,8.075000000000001], // Window horizontal frame
  [24.55,6.425000000000001,7.925,29.45,6.475,8.075000000000001], // Window horizontal frame
  [24.55,6.005000000000001,7.925,29.45,6.055,8.075000000000001], // Window horizontal frame
  [29.375,4.7250000000000005,7.925000000000001,29.424999999999997,6.425000000000001,8.075000000000001], // Window jamb
  [26.975,4.7250000000000005,7.925,27.025,6.425000000000001,8.075], // Window jamb
  [24.575000000000003,4.7250000000000005,7.925,24.625,6.425000000000001,8.075], // Window jamb
  [27.028,6.058,7.98,29.372,6.422000000000001,8.02], // Fixed window transom
  [27.028,4.731,8.031,28.218999999999998,5.9990000000000006,8.065], // Fixed window sash
  [24.628,6.058,7.9799999999999995,26.972,6.422000000000001,8.02], // Fixed window transom
  [24.628,4.731,8.031,25.819,5.9990000000000006,8.065], // Fixed window sash
  [29.925,8.174999999999999,0.24999999999999978,30.075,8.225,3.6500000000000004], // Window horizontal frame
  [29.925,10.025,0.24999999999999978,30.075,10.075000000000001,3.6500000000000004], // Window horizontal frame
  [29.925,9.605,0.24999999999999978,30.075,9.655000000000001,3.6500000000000004], // Window horizontal frame
  [29.925,8.225,0.2749999999999999,30.075,10.025,0.32499999999999973], // Window jamb
  [29.925,8.225,1.925,30.075,10.025,1.9749999999999999], // Window jamb
  [29.925,8.225,3.575,30.075,10.025,3.625], // Window jamb
  [29.98,9.658000000000001,0.32799999999999985,30.02,10.022,1.922], // Fixed window transom
  [30.031,8.231,1.1059999999999999,30.065,9.599,1.922], // Fixed window sash
  [29.98,9.658000000000001,1.9779999999999998,30.02,10.022,3.572], // Fixed window transom
  [30.031,8.231,2.756,30.065,9.599,3.572], // Fixed window sash
  [24.55,8.275,7.925,29.45,8.325000000000001,8.075000000000001], // Window horizontal frame
  [24.55,10.025,7.925,29.45,10.075000000000001,8.075000000000001], // Window horizontal frame
  [24.55,9.605,7.925,29.45,9.655000000000001,8.075000000000001], // Window horizontal frame
  [29.375,8.325000000000001,7.925000000000001,29.424999999999997,10.025,8.075000000000001], // Window jamb
  [26.975,8.325000000000001,7.925,27.025,10.025,8.075], // Window jamb
  [24.575000000000003,8.325000000000001,7.925,24.625,10.025,8.075], // Window jamb
  [27.028,9.658000000000001,7.98,29.372,10.022,8.02], // Fixed window transom
  [27.028,8.331000000000001,8.031,28.218999999999998,9.599,8.065], // Fixed window sash
  [24.628,9.658000000000001,7.9799999999999995,26.972,10.022,8.02], // Fixed window transom
  [24.628,8.331000000000001,8.031,25.819,9.599,8.065], // Fixed window sash
  [29.925,11.775,0.24999999999999978,30.075,11.825000000000001,3.6500000000000004], // Window horizontal frame
  [29.925,13.625,0.24999999999999978,30.075,13.675,3.6500000000000004], // Window horizontal frame
  [29.925,13.205,0.24999999999999978,30.075,13.255,3.6500000000000004], // Window horizontal frame
  [29.925,11.825000000000001,0.2749999999999999,30.075,13.625,0.32499999999999973], // Window jamb
  [29.925,11.825000000000001,1.925,30.075,13.625,1.9749999999999999], // Window jamb
  [29.925,11.825000000000001,3.575,30.075,13.625,3.625], // Window jamb
  [29.98,13.258000000000001,0.32799999999999985,30.02,13.622,1.922], // Fixed window transom
  [30.031,11.831000000000001,1.1059999999999999,30.065,13.199,1.922], // Fixed window sash
  [29.98,13.258000000000001,1.9779999999999998,30.02,13.622,3.572], // Fixed window transom
  [30.031,11.831000000000001,2.756,30.065,13.199,3.572], // Fixed window sash
  [24.55,11.875,7.925,29.45,11.925,8.075000000000001], // Window horizontal frame
  [24.55,13.625,7.925,29.45,13.675,8.075000000000001], // Window horizontal frame
  [24.55,13.205,7.925,29.45,13.255,8.075000000000001], // Window horizontal frame
  [29.375,11.925,7.925000000000001,29.424999999999997,13.625,8.075000000000001], // Window jamb
  [26.975,11.925,7.925,27.025,13.625,8.075], // Window jamb
  [24.575000000000003,11.925,7.925,24.625,13.625,8.075], // Window jamb
  [27.028,13.258000000000001,7.98,29.372,13.622,8.02], // Fixed window transom
  [27.028,11.931000000000001,8.031,28.218999999999998,13.199,8.065], // Fixed window sash
  [24.628,13.258000000000001,7.9799999999999995,26.972,13.622,8.02], // Fixed window transom
  [24.628,11.931000000000001,8.031,25.819,13.199,8.065], // Fixed window sash
  [-17.85,1.0750000000000002,-25.075,-14.149999999999999,1.125,-24.925], // Window horizontal frame
  [-17.85,2.775,-25.075,-14.149999999999999,2.8249999999999997,-24.925], // Window horizontal frame
  [-17.85,2.355,-25.075,-14.149999999999999,2.405,-24.925], // Window horizontal frame
  [-14.225,1.125,-25.075,-14.174999999999999,2.775,-24.925], // Window jamb
  [-16.025,1.125,-25.075,-15.975,2.775,-24.925], // Window jamb
  [-17.825,1.125,-25.075,-17.775000000000002,2.775,-24.925], // Window jamb
  [-15.972,2.408,-25.02,-14.228,2.772,-24.98], // Fixed window transom
  [-15.972,1.1310000000000002,-24.969,-15.081,2.3489999999999998,-24.935], // Fixed window sash
  [-17.772000000000002,2.408,-25.02,-16.028,2.772,-24.98], // Fixed window transom
  [-17.772000000000002,1.1310000000000002,-24.969,-16.881,2.3489999999999998,-24.935], // Fixed window sash
  [-17.85,1.0750000000000002,-28.075,-14.149999999999999,1.125,-27.925], // Window horizontal frame
  [-17.85,2.775,-28.075,-14.149999999999999,2.8249999999999997,-27.925], // Window horizontal frame
  [-17.85,2.355,-28.075,-14.149999999999999,2.405,-27.925], // Window horizontal frame
  [-17.825,1.125,-28.075,-17.775000000000002,2.775,-27.925], // Window jamb
  [-16.025,1.125,-28.075,-15.975,2.775,-27.925], // Window jamb
  [-14.225,1.125,-28.075,-14.174999999999999,2.775,-27.925], // Window jamb
  [-17.772000000000002,2.408,-28.02,-16.028,2.772,-27.98], // Fixed window transom
  [-16.919,1.1310000000000002,-28.065,-16.028,2.3489999999999998,-28.031], // Fixed window sash
  [-15.972,2.408,-28.02,-14.228,2.772,-27.98], // Fixed window transom
  [-15.119,1.1310000000000002,-28.065,-14.228,2.3489999999999998,-28.031], // Fixed window sash
  [-20.564833333333333,1.036,7.66,-20.39483333333333,1.1680000000000001,7.83], // Windowsill flower pot
  [-12.564833333333334,1.036,7.66,-12.394833333333333,1.1680000000000001,7.83], // Windowsill flower pot
  [-11.596833333333333,1.0860000000000003,-3.83,-11.426833333333331,1.2180000000000004,-3.66], // Windowsill flower pot
  [3.435166666666667,1.036,7.66,3.605166666666667,1.1680000000000001,7.83], // Windowsill flower pot
  [11.435166666666666,1.036,7.66,11.605166666666667,1.1680000000000001,7.83], // Windowsill flower pot
  [12.403166666666667,1.0860000000000003,-3.83,12.573166666666669,1.2180000000000004,-3.66], // Windowsill flower pot
  [21.148999999999997,1.2360000000000002,-1.3399999999999999,21.319,1.3680000000000003,-1.17], // Windowsill flower pot
  [-20.564833333333333,4.636000000000001,7.66,-20.39483333333333,4.768000000000001,7.83], // Windowsill flower pot
  [-12.564833333333334,4.636000000000001,7.66,-12.394833333333333,4.768000000000001,7.83], // Windowsill flower pot
  [-11.596833333333333,4.686000000000001,-3.83,-11.426833333333331,4.8180000000000005,-3.66], // Windowsill flower pot
  [-2.851,4.836,-1.3399999999999999,-2.681,4.968,-1.17], // Windowsill flower pot
  [3.435166666666667,4.636000000000001,7.66,3.605166666666667,4.768000000000001,7.83], // Windowsill flower pot
  [4.4031666666666665,4.686000000000001,-3.83,4.573166666666666,4.8180000000000005,-3.66], // Windowsill flower pot
  [13.149,4.836,-1.3399999999999999,13.319,4.968,-1.17], // Windowsill flower pot
  [19.435166666666667,4.636000000000001,7.66,19.60516666666667,4.768000000000001,7.83], // Windowsill flower pot
  [20.403166666666664,4.686000000000001,-3.83,20.573166666666665,4.8180000000000005,-3.66], // Windowsill flower pot
  [-18.851000000000003,8.435999999999998,-1.3399999999999999,-18.681,8.567999999999998,-1.17], // Windowsill flower pot
  [-10.851,8.435999999999998,-1.3399999999999999,-10.681,8.567999999999998,-1.17], // Windowsill flower pot
  [-4.5648333333333335,8.235999999999999,7.66,-4.394833333333334,8.367999999999999,7.83], // Windowsill flower pot
  [-3.596833333333333,8.286,-3.83,-3.426833333333333,8.418,-3.66], // Windowsill flower pot
  [5.149,8.435999999999998,-1.3399999999999999,5.319,8.567999999999998,-1.17], // Windowsill flower pot
  [11.435166666666666,8.235999999999999,7.66,11.605166666666667,8.367999999999999,7.83], // Windowsill flower pot
  [12.403166666666667,8.286,-3.83,12.573166666666669,8.418,-3.66], // Windowsill flower pot
  [21.148999999999997,8.435999999999998,-1.3399999999999999,21.319,8.567999999999998,-1.17], // Windowsill flower pot
  [-29.830000000000002,1.036,-8.589833333333335,-29.66,1.1680000000000001,-8.419833333333333], // Windowsill flower pot
  [-18.34,1.0860000000000003,-7.596833333333333,-18.169999999999998,1.2180000000000004,-7.426833333333333], // Windowsill flower pot
  [-20.830000000000002,1.2360000000000002,-15.194750000000004,-20.66,1.3680000000000003,-15.024750000000003], // Windowsill flower pot
  [-29.830000000000002,1.286,-23.1315,-29.66,1.4180000000000001,-22.961499999999997], // Windowsill flower pot
  [-20.830000000000002,4.836,-7.19475,-20.66,4.968,-7.02475], // Windowsill flower pot
  [-29.830000000000002,4.636000000000001,-16.58983333333333,-29.66,4.768000000000001,-16.41983333333333], // Windowsill flower pot
  [-18.34,4.686000000000001,-15.596833333333338,-18.169999999999998,4.8180000000000005,-15.426833333333336], // Windowsill flower pot
  [-29.830000000000002,4.886000000000001,-27.1315,-29.66,5.018000000000001,-26.961499999999997], // Windowsill flower pot
  [-20.830000000000002,8.435999999999998,-7.19475,-20.66,8.567999999999998,-7.02475], // Windowsill flower pot
  [-29.830000000000002,8.235999999999999,-16.58983333333333,-29.66,8.367999999999999,-16.41983333333333], // Windowsill flower pot
  [-18.34,8.286,-15.596833333333338,-18.169999999999998,8.418,-15.426833333333336], // Windowsill flower pot
  [-29.830000000000002,8.485999999999999,-27.1315,-29.66,8.617999999999999,-26.961499999999997], // Windowsill flower pot
  [-12.685,0,7.37,-11.315,0.8,7.79], // Storage cabinet body
  [3.315,0,7.37,4.6850000000000005,0.8,7.79], // Storage cabinet body
  [11.315,0,7.37,12.685,0.8,7.79], // Storage cabinet body
  [19.315,0,7.37,20.685,0.8,7.79], // Storage cabinet body
  [-20.685,3.6,7.37,-19.315,4.4,7.79], // Storage cabinet body
  [-12.685,3.6,7.37,-11.315,4.4,7.79], // Storage cabinet body
  [-4.6850000000000005,3.6,7.37,-3.315,4.4,7.79], // Storage cabinet body
  [3.315,3.6,7.37,4.6850000000000005,4.4,7.79], // Storage cabinet body
  [11.315,3.6,7.37,12.685,4.4,7.79], // Storage cabinet body
  [-20.685,7.2,7.37,-19.315,8,7.79], // Storage cabinet body
  [-12.685,7.2,7.37,-11.315,8,7.79], // Storage cabinet body
  [-4.6850000000000005,7.2,7.37,-3.315,8,7.79], // Storage cabinet body
  [3.315,7.2,7.37,4.6850000000000005,8,7.79], // Storage cabinet body
  [11.315,7.2,7.37,12.685,8,7.79], // Storage cabinet body
  [-21.81,0,1.3,-21.23,0.98,1.9000000000000001], // Staff office chair
  [-21.2,0,1.0250000000000001,-20.44,0.78,2.175], // Staff office desk
  [-19.57,0,1.3,-18.990000000000002,0.98,1.9000000000000001], // Staff office chair
  [-20.36,0,1.0250000000000001,-19.6,0.78,2.175], // Staff office desk
  [-21.81,0,2.6500000000000004,-21.23,0.98,3.25], // Staff office chair
  [-21.2,0,2.375,-20.44,0.78,3.5250000000000004], // Staff office desk
  [-19.57,0,2.6500000000000004,-18.990000000000002,0.98,3.25], // Staff office chair
  [-20.36,0,2.375,-19.6,0.78,3.5250000000000004], // Staff office desk
  [-21.81,0,4.65,-21.23,0.98,5.25], // Staff office chair
  [-21.2,0,4.375,-20.44,0.78,5.525], // Staff office desk
  [-19.57,0,4.65,-18.990000000000002,0.98,5.25], // Staff office chair
  [-20.36,0,4.375,-19.6,0.78,5.525], // Staff office desk
  [-21.81,0,6,-21.23,0.98,6.6], // Staff office chair
  [-21.2,0,5.725,-20.44,0.78,6.875], // Staff office desk
  [-19.57,0,6,-18.990000000000002,0.98,6.6], // Staff office chair
  [-20.36,0,5.725,-19.6,0.78,6.875], // Staff office desk
  [-16.83,0,5.2,-16.25,0.98,5.8], // Staff office chair
  [-17.78,0,4.8,-16.86,0.78,6.2], // Staff office desk
  [-23.81,0,1.4899999999999998,-23.09,0.96,2.81], // Staff reference storage
  [-23.81,0,2.84,-23.09,0.96,4.16], // Staff reference storage
  [-23.81,0,4.1899999999999995,-23.09,0.96,5.51], // Staff reference storage
  [-16.79,0,2.215,-16.15,1.82,3.9850000000000003], // Staff filing cabinet
  [-17.279999999999998,0,0.6900000000000002,-16.34,1.1,1.55], // Shared photocopier
  [-18.52,0,7.239999999999999,-16.52,0.9,7.8], // Staff tea counter
  [-23.75,0,6.115,-23.11,1.1,7.105], // Teacher mail slots
  [18.36,3.6000000000000005,1.075,19.439999999999998,4.37,1.7249999999999999], // Seminar room table
  [18.39,3.6,0.43999999999999995,18.869999999999997,4.46,0.9199999999999999], // Seminar room chair
  [18.930000000000003,3.6,0.43999999999999995,19.41,4.46,0.9199999999999999], // Seminar room chair
  [19.48,3.6000000000000005,1.075,20.56,4.37,1.7249999999999999], // Seminar room table
  [19.51,3.6,0.43999999999999995,19.99,4.46,0.9199999999999999], // Seminar room chair
  [20.05,3.6,0.43999999999999995,20.529999999999998,4.46,0.9199999999999999], // Seminar room chair
  [20.6,3.6000000000000005,1.075,21.68,4.37,1.7249999999999999], // Seminar room table
  [20.63,3.6,0.43999999999999995,21.109999999999996,4.46,0.9199999999999999], // Seminar room chair
  [21.17,3.6,0.43999999999999995,21.65,4.46,0.9199999999999999], // Seminar room chair
  [18.36,3.6000000000000005,5.075,19.439999999999998,4.37,5.7250000000000005], // Seminar room table
  [18.39,3.6,5.88,18.869999999999997,4.46,6.36], // Seminar room chair
  [18.930000000000003,3.6,5.88,19.41,4.46,6.36], // Seminar room chair
  [19.48,3.6000000000000005,5.075,20.56,4.37,5.7250000000000005], // Seminar room table
  [19.51,3.6,5.88,19.99,4.46,6.36], // Seminar room chair
  [20.05,3.6,5.88,20.529999999999998,4.46,6.36], // Seminar room chair
  [20.6,3.6000000000000005,5.075,21.68,4.37,5.7250000000000005], // Seminar room table
  [20.63,3.6,5.88,21.109999999999996,4.46,6.36], // Seminar room chair
  [21.17,3.6,5.88,21.65,4.46,6.36], // Seminar room chair
  [21.795,3.6000000000000005,1.7499999999999998,22.445,4.37,2.8499999999999996], // Seminar room table
  [22.610000000000003,3.6,2.0599999999999996,23.09,4.46,2.54], // Seminar room chair
  [21.795,3.6000000000000005,2.9000000000000004,22.445,4.37,4], // Seminar room table
  [22.610000000000003,3.6,3.21,23.09,4.46,3.6900000000000004], // Seminar room chair
  [21.795,3.6000000000000005,4.05,22.445,4.37,5.1499999999999995], // Seminar room table
  [22.610000000000003,3.6,4.359999999999999,23.09,4.46,4.84], // Seminar room chair
  [16.740000000000002,3.6000000000000005,5.455,17.32,4.69,5.984999999999999], // Seminar room lectern
  [18.375,3.6000000000000005,7.335000000000001,21.424999999999997,4.44,7.785], // Seminar room cabinet
  [19.224999999999998,7.2,1.7499999999999996,20.675,7.97,5.449999999999999], // Student council table
  [18.610000000000003,7.2,2.01,19.09,8.06,2.49], // Student council chair
  [20.810000000000002,7.2,2.01,21.29,8.06,2.49], // Student council chair
  [18.610000000000003,7.2,2.91,19.09,8.06,3.3900000000000006], // Student council chair
  [20.810000000000002,7.2,2.91,21.29,8.06,3.3900000000000006], // Student council chair
  [18.610000000000003,7.2,3.8099999999999996,19.09,8.06,4.29], // Student council chair
  [20.810000000000002,7.2,3.8099999999999996,21.29,8.06,4.29], // Student council chair
  [18.610000000000003,7.2,4.71,19.09,8.06,5.19], // Student council chair
  [20.810000000000002,7.2,4.71,21.29,8.06,5.19], // Student council chair
  [19.71,7.2,1.14,20.189999999999998,8.06,1.6199999999999999], // Student council chair
  [19.71,7.2,5.58,20.189999999999998,8.06,6.0600000000000005], // Student council chair
  [21.555,7.2,6.8549999999999995,23.405,7.97,7.505], // Student council table
  [22.240000000000002,7.2,6.2,22.72,8.06,6.680000000000001], // Student council chair
  [16.235,7.2,5.41,16.685000000000002,8.040000000000001,7.3100000000000005], // Student council cabinet
  [16.95,7.2,7.355,19.05,8.040000000000001,7.805], // Student council cabinet
  [19.585,7.75,-0.86,20.015,8.27,-0.5599999999999999], // Student council suggestion box
  [16.224999999999998,7.2,0.6599999999999999,16.895,8.26,1.24], // Student council festival supplies
  [-29.125,0,-19.810000000000002,-26.575000000000003,2.075,-19.47], // Library bookcase
  [-25.9,0,-19.810000000000002,-22.6,2.075,-19.47], // Library bookcase
  [-27.625,0,-17.93,-26.075000000000003,1.25,-17.21], // Library bookcase
  [-24.775,0,-17.93,-23.225,1.25,-17.21], // Library bookcase
  [-27.305,0,-15.67,-26.255000000000003,0.77,-14.17], // Library reading table
  [-27.86,0,-15.549999999999999,-27.380000000000003,0.85,-15.069999999999999], // Library reading chair
  [-27.86,0,-14.770000000000001,-27.380000000000003,0.85,-14.290000000000001], // Library reading chair
  [-26.179999999999996,0,-15.549999999999999,-25.7,0.85,-15.069999999999999], // Library reading chair
  [-26.179999999999996,0,-14.770000000000001,-25.7,0.85,-14.290000000000001], // Library reading chair
  [-24.384999999999998,0,-15.67,-23.335,0.77,-14.17], // Library reading table
  [-24.939999999999998,0,-15.549999999999999,-24.46,0.85,-15.069999999999999], // Library reading chair
  [-24.939999999999998,0,-14.770000000000001,-24.46,0.85,-14.290000000000001], // Library reading chair
  [-23.259999999999998,0,-15.549999999999999,-22.78,0.85,-15.069999999999999], // Library reading chair
  [-23.259999999999998,0,-14.770000000000001,-22.78,0.85,-14.290000000000001], // Library reading chair
  [-29.83,0,-18.7,-29.25,0.77,-13.9], // Library window study counter
  [-29.189999999999998,0,-18.09,-28.71,0.85,-17.610000000000003], // Library reading chair
  [-29.189999999999998,0,-16.54,-28.71,0.85,-16.060000000000002], // Library reading chair
  [-29.189999999999998,0,-14.99,-28.71,0.85,-14.51], // Library reading chair
  [-22.59,0,-15.57,-21.41,1,-14.79], // Library borrowing counter
  [-22.299999999999997,0,-16.369999999999997,-21.82,0.85,-15.889999999999999], // Library reading chair
  [-22.029999999999998,0,-19.134999999999998,-21.349999999999998,0.98,-18.665], // Library book trolley
  [-24.235,0,-12.655000000000001,-22.725,1.36,-12.225000000000001], // Library new arrivals display
  [-29.725,0,-12.695,-28.975,1.4,-12.265], // Library newspaper rack
  [-28.549999999999997,3.6000000000000005,-6.7,-26.25,4.45,-5.8], // Science laboratory: student workbench
  [-28.255,3.5999999999999996,-5.875,-27.904999999999998,4.08,-5.525], // Science laboratory: stool chair
  [-27.555,3.5999999999999996,-5.875,-27.205,4.08,-5.525], // Science laboratory: stool chair
  [-28.255,3.5999999999999996,-6.975,-27.904999999999998,4.08,-6.625], // Science laboratory: stool chair
  [-27.555,3.5999999999999996,-6.975,-27.205,4.08,-6.625], // Science laboratory: stool chair
  [-24.799999999999997,3.6000000000000005,-6.7,-22.5,4.45,-5.8], // Science laboratory: student workbench
  [-24.505,3.5999999999999996,-5.875,-24.154999999999998,4.08,-5.525], // Science laboratory: stool chair
  [-23.805000000000003,3.5999999999999996,-5.875,-23.455000000000002,4.08,-5.525], // Science laboratory: stool chair
  [-24.505,3.5999999999999996,-6.975,-24.154999999999998,4.08,-6.625], // Science laboratory: stool chair
  [-23.805000000000003,3.5999999999999996,-6.975,-23.455000000000002,4.08,-6.625], // Science laboratory: stool chair
  [-28.549999999999997,3.6000000000000005,-8.799999999999999,-26.25,4.45,-7.8999999999999995], // Science laboratory: student workbench
  [-28.255,3.5999999999999996,-7.975,-27.904999999999998,4.08,-7.625], // Science laboratory: stool chair
  [-27.555,3.5999999999999996,-7.975,-27.205,4.08,-7.625], // Science laboratory: stool chair
  [-28.255,3.5999999999999996,-9.075,-27.904999999999998,4.08,-8.724999999999998], // Science laboratory: stool chair
  [-27.555,3.5999999999999996,-9.075,-27.205,4.08,-8.724999999999998], // Science laboratory: stool chair
  [-24.799999999999997,3.6000000000000005,-8.799999999999999,-22.5,4.45,-7.8999999999999995], // Science laboratory: student workbench
  [-24.505,3.5999999999999996,-7.975,-24.154999999999998,4.08,-7.625], // Science laboratory: stool chair
  [-23.805000000000003,3.5999999999999996,-7.975,-23.455000000000002,4.08,-7.625], // Science laboratory: stool chair
  [-24.505,3.5999999999999996,-9.075,-24.154999999999998,4.08,-8.724999999999998], // Science laboratory: stool chair
  [-23.805000000000003,3.5999999999999996,-9.075,-23.455000000000002,4.08,-8.724999999999998], // Science laboratory: stool chair
  [-28.549999999999997,3.6000000000000005,-10.899999999999999,-26.25,4.45,-10], // Science laboratory: student workbench
  [-28.255,3.5999999999999996,-10.075000000000001,-27.904999999999998,4.08,-9.725], // Science laboratory: stool chair
  [-27.555,3.5999999999999996,-10.075000000000001,-27.205,4.08,-9.725], // Science laboratory: stool chair
  [-28.255,3.5999999999999996,-11.175,-27.904999999999998,4.08,-10.825], // Science laboratory: stool chair
  [-27.555,3.5999999999999996,-11.175,-27.205,4.08,-10.825], // Science laboratory: stool chair
  [-24.799999999999997,3.6000000000000005,-10.899999999999999,-22.5,4.45,-10], // Science laboratory: student workbench
  [-24.505,3.5999999999999996,-10.075000000000001,-24.154999999999998,4.08,-9.725], // Science laboratory: stool chair
  [-23.805000000000003,3.5999999999999996,-10.075000000000001,-23.455000000000002,4.08,-9.725], // Science laboratory: stool chair
  [-24.505,3.5999999999999996,-11.175,-24.154999999999998,4.08,-10.825], // Science laboratory: stool chair
  [-23.805000000000003,3.5999999999999996,-11.175,-23.455000000000002,4.08,-10.825], // Science laboratory: stool chair
  [-27.625,3.6,-5.35,-25.275,4.48,-4.73], // Science laboratory: teacher demonstration bench
  [-29.650000000000002,3.6000000000000005,-11.870000000000001,-27.55,5.840000000000001,-11.41], // Science laboratory: apparatus cabinet
  [-26.95,3.6000000000000005,-11.870000000000001,-24.45,5.840000000000001,-11.41], // Science laboratory: apparatus cabinet
  [-23.92,3.6000000000000005,-11.870000000000001,-21.72,5.840000000000001,-11.41], // Science laboratory: apparatus cabinet
  [-28.549999999999997,3.6,-14.7,-26.25,4.36,-13.8], // Art studio: student workbench
  [-28.255,3.5999999999999996,-13.875,-27.904999999999998,4.08,-13.524999999999999], // Art studio: stool chair
  [-27.555,3.5999999999999996,-13.875,-27.205,4.08,-13.524999999999999], // Art studio: stool chair
  [-28.255,3.5999999999999996,-14.975000000000001,-27.904999999999998,4.08,-14.625], // Art studio: stool chair
  [-27.555,3.5999999999999996,-14.975000000000001,-27.205,4.08,-14.625], // Art studio: stool chair
  [-24.799999999999997,3.6,-14.7,-22.5,4.36,-13.8], // Art studio: student workbench
  [-24.505,3.5999999999999996,-13.875,-24.154999999999998,4.08,-13.524999999999999], // Art studio: stool chair
  [-23.805000000000003,3.5999999999999996,-13.875,-23.455000000000002,4.08,-13.524999999999999], // Art studio: stool chair
  [-24.505,3.5999999999999996,-14.975000000000001,-24.154999999999998,4.08,-14.625], // Art studio: stool chair
  [-23.805000000000003,3.5999999999999996,-14.975000000000001,-23.455000000000002,4.08,-14.625], // Art studio: stool chair
  [-28.549999999999997,3.6,-16.8,-26.25,4.36,-15.900000000000002], // Art studio: student workbench
  [-28.255,3.5999999999999996,-15.975000000000001,-27.904999999999998,4.08,-15.625], // Art studio: stool chair
  [-27.555,3.5999999999999996,-15.975000000000001,-27.205,4.08,-15.625], // Art studio: stool chair
  [-28.255,3.5999999999999996,-17.075,-27.904999999999998,4.08,-16.724999999999998], // Art studio: stool chair
  [-27.555,3.5999999999999996,-17.075,-27.205,4.08,-16.724999999999998], // Art studio: stool chair
  [-24.799999999999997,3.6,-16.8,-22.5,4.36,-15.900000000000002], // Art studio: student workbench
  [-24.505,3.5999999999999996,-15.975000000000001,-24.154999999999998,4.08,-15.625], // Art studio: stool chair
  [-23.805000000000003,3.5999999999999996,-15.975000000000001,-23.455000000000002,4.08,-15.625], // Art studio: stool chair
  [-24.505,3.5999999999999996,-17.075,-24.154999999999998,4.08,-16.724999999999998], // Art studio: stool chair
  [-23.805000000000003,3.5999999999999996,-17.075,-23.455000000000002,4.08,-16.724999999999998], // Art studio: stool chair
  [-28.549999999999997,3.6,-18.9,-26.25,4.36,-18], // Art studio: student workbench
  [-28.255,3.5999999999999996,-18.075,-27.904999999999998,4.08,-17.724999999999998], // Art studio: stool chair
  [-27.555,3.5999999999999996,-18.075,-27.205,4.08,-17.724999999999998], // Art studio: stool chair
  [-28.255,3.5999999999999996,-19.175,-27.904999999999998,4.08,-18.825], // Art studio: stool chair
  [-27.555,3.5999999999999996,-19.175,-27.205,4.08,-18.825], // Art studio: stool chair
  [-24.799999999999997,3.6,-18.9,-22.5,4.36,-18], // Art studio: student workbench
  [-24.505,3.5999999999999996,-18.075,-24.154999999999998,4.08,-17.724999999999998], // Art studio: stool chair
  [-23.805000000000003,3.5999999999999996,-18.075,-23.455000000000002,4.08,-17.724999999999998], // Art studio: stool chair
  [-24.505,3.5999999999999996,-19.175,-24.154999999999998,4.08,-18.825], // Art studio: stool chair
  [-23.805000000000003,3.5999999999999996,-19.175,-23.455000000000002,4.08,-18.825], // Art studio: stool chair
  [-21.765,3.6,-18.075,-21.155,4.5600000000000005,-14.724999999999998], // Art studio: brush washing station
  [-29.575000000000003,3.6,-19.875,-28.125,4.5600000000000005,-19.424999999999997], // Art studio: paper storage
  [-23.375,3.6,-19.875,-21.924999999999997,4.5600000000000005,-19.424999999999997], // Art studio: paper storage
  [-21.68,3.6,-19.69,-21.339999999999996,4.36,-19.349999999999998], // Art studio: paper roll holder
  [-26.08,3.6000000000000005,-19.815,-25.08,5.28,-19.224999999999998], // Art studio: drying rack
  [-29.85,3.6,-17.05,-29.21,4.34,-15.85], // Art studio: still life table
  [-29.790000000000003,3.5999999999999996,-14.425,-29.23,5.16,-13.895], // Art studio: easel
  [-29.790000000000003,3.5999999999999996,-18.665,-29.23,5.16,-18.134999999999998], // Art studio: easel
  [-28.965,3.6000000000000005,-12.9,-28.514999999999997,4.62,-12.44], // Art studio: sculpture pedestal
  [-27.575,3.6,-13.33,-25.325,4.38,-12.709999999999999], // Art studio: art teacher table
  [-13.825000000000001,0,2.425,-12.775,0.84,4.575], // Principal executive desk
  [-14.47,0,3.15,-13.81,1.3,3.85], // Executive chair
  [-12.03,0,2.3,-11.37,1.02,3], // Upholstered chair
  [-12.03,0,3.9999999999999996,-11.37,1.02,4.699999999999999], // Upholstered chair
  [-9.209999999999999,0,4.035,-8.35,1.08,6.0649999999999995], // Office waiting sofa
  [-10.554999999999998,0,4.5,-9.905,0.46,5.6], // Office coffee table
  [1.025,0,2.7,1.875,0.8,4.3], // Teacher desk
  [0.42,0,3.15,1.08,1.02,3.85], // Upholstered chair
  [2.6,0,0.675,3.1999999999999997,0.76,1.5250000000000001], // Desk
  [3.175,-0.010000000000000009,0.8700000000000001,3.7249999999999996,0.89,1.33], // Chair
  [2.6,0,2.325,3.1999999999999997,0.76,3.175], // Desk
  [3.175,-0.010000000000000009,2.52,3.7249999999999996,0.89,2.98], // Chair
  [2.6,0,3.9750000000000005,3.1999999999999997,0.76,4.825], // Desk
  [3.175,-0.010000000000000009,4.17,3.7249999999999996,0.89,4.630000000000001], // Chair
  [2.6,0,5.624999999999999,3.1999999999999997,0.76,6.474999999999999], // Desk
  [3.175,-0.010000000000000009,5.8199999999999985,3.7249999999999996,0.89,6.279999999999999], // Chair
  [3.75,0,0.675,4.35,0.76,1.5250000000000001], // Desk
  [4.324999999999999,-0.010000000000000009,0.8700000000000001,4.875,0.89,1.33], // Chair
  [3.75,0,2.325,4.35,0.76,3.175], // Desk
  [4.324999999999999,-0.010000000000000009,2.52,4.875,0.89,2.98], // Chair
  [3.75,0,3.9750000000000005,4.35,0.76,4.825], // Desk
  [4.324999999999999,-0.010000000000000009,4.17,4.875,0.89,4.630000000000001], // Chair
  [3.75,0,5.624999999999999,4.35,0.76,6.474999999999999], // Desk
  [4.324999999999999,-0.010000000000000009,5.8199999999999985,4.875,0.89,6.279999999999999], // Chair
  [4.8999999999999995,0,0.675,5.499999999999999,0.76,1.5250000000000001], // Desk
  [5.474999999999999,-0.010000000000000009,0.8700000000000001,6.0249999999999995,0.89,1.33], // Chair
  [4.8999999999999995,0,2.325,5.499999999999999,0.76,3.175], // Desk
  [5.474999999999999,-0.010000000000000009,2.52,6.0249999999999995,0.89,2.98], // Chair
  [4.8999999999999995,0,3.9750000000000005,5.499999999999999,0.76,4.825], // Desk
  [5.474999999999999,-0.010000000000000009,4.17,6.0249999999999995,0.89,4.630000000000001], // Chair
  [4.8999999999999995,0,5.624999999999999,5.499999999999999,0.76,6.474999999999999], // Desk
  [5.474999999999999,-0.010000000000000009,5.8199999999999985,6.0249999999999995,0.89,6.279999999999999], // Chair
  [6.05,0,0.675,6.6499999999999995,0.76,1.5250000000000001], // Desk
  [6.624999999999999,-0.010000000000000009,0.8700000000000001,7.175,0.89,1.33], // Chair
  [6.05,0,2.325,6.6499999999999995,0.76,3.175], // Desk
  [6.624999999999999,-0.010000000000000009,2.52,7.175,0.89,2.98], // Chair
  [6.05,0,3.9750000000000005,6.6499999999999995,0.76,4.825], // Desk
  [6.624999999999999,-0.010000000000000009,4.17,7.175,0.89,4.630000000000001], // Chair
  [6.05,0,5.624999999999999,6.6499999999999995,0.76,6.474999999999999], // Desk
  [6.624999999999999,-0.010000000000000009,5.8199999999999985,7.175,0.89,6.279999999999999], // Chair
  [9.024999999999999,0,2.7,9.875,0.8,4.3], // Teacher desk
  [8.42,0,3.15,9.08,1.02,3.85], // Upholstered chair
  [10.6,0,0.675,11.200000000000001,0.76,1.5250000000000001], // Desk
  [11.175,-0.010000000000000009,0.8700000000000001,11.725000000000001,0.89,1.33], // Chair
  [10.6,0,2.325,11.200000000000001,0.76,3.175], // Desk
  [11.175,-0.010000000000000009,2.52,11.725000000000001,0.89,2.98], // Chair
  [10.6,0,3.9750000000000005,11.200000000000001,0.76,4.825], // Desk
  [11.175,-0.010000000000000009,4.17,11.725000000000001,0.89,4.630000000000001], // Chair
  [10.6,0,5.624999999999999,11.200000000000001,0.76,6.474999999999999], // Desk
  [11.175,-0.010000000000000009,5.8199999999999985,11.725000000000001,0.89,6.279999999999999], // Chair
  [11.75,0,0.675,12.350000000000001,0.76,1.5250000000000001], // Desk
  [12.325000000000001,-0.010000000000000009,0.8700000000000001,12.875000000000002,0.89,1.33], // Chair
  [11.75,0,2.325,12.350000000000001,0.76,3.175], // Desk
  [12.325000000000001,-0.010000000000000009,2.52,12.875000000000002,0.89,2.98], // Chair
  [11.75,0,3.9750000000000005,12.350000000000001,0.76,4.825], // Desk
  [12.325000000000001,-0.010000000000000009,4.17,12.875000000000002,0.89,4.630000000000001], // Chair
  [11.75,0,5.624999999999999,12.350000000000001,0.76,6.474999999999999], // Desk
  [12.325000000000001,-0.010000000000000009,5.8199999999999985,12.875000000000002,0.89,6.279999999999999], // Chair
  [12.899999999999999,0,0.675,13.5,0.76,1.5250000000000001], // Desk
  [13.475,-0.010000000000000009,0.8700000000000001,14.025,0.89,1.33], // Chair
  [12.899999999999999,0,2.325,13.5,0.76,3.175], // Desk
  [13.475,-0.010000000000000009,2.52,14.025,0.89,2.98], // Chair
  [12.899999999999999,0,3.9750000000000005,13.5,0.76,4.825], // Desk
  [13.475,-0.010000000000000009,4.17,14.025,0.89,4.630000000000001], // Chair
  [12.899999999999999,0,5.624999999999999,13.5,0.76,6.474999999999999], // Desk
  [13.475,-0.010000000000000009,5.8199999999999985,14.025,0.89,6.279999999999999], // Chair
  [14.049999999999999,0,0.675,14.65,0.76,1.5250000000000001], // Desk
  [14.625,-0.010000000000000009,0.8700000000000001,15.175,0.89,1.33], // Chair
  [14.049999999999999,0,2.325,14.65,0.76,3.175], // Desk
  [14.625,-0.010000000000000009,2.52,15.175,0.89,2.98], // Chair
  [14.049999999999999,0,3.9750000000000005,14.65,0.76,4.825], // Desk
  [14.625,-0.010000000000000009,4.17,15.175,0.89,4.630000000000001], // Chair
  [14.049999999999999,0,5.624999999999999,14.65,0.76,6.474999999999999], // Desk
  [14.625,-0.010000000000000009,5.8199999999999985,15.175,0.89,6.279999999999999], // Chair
  [17.025,0,2.7,17.875,0.8,4.3], // Teacher desk
  [16.42,0,3.15,17.08,1.02,3.85], // Upholstered chair
  [18.599999999999998,0,0.675,19.2,0.76,1.5250000000000001], // Desk
  [19.175,-0.010000000000000009,0.8700000000000001,19.724999999999998,0.89,1.33], // Chair
  [18.599999999999998,0,2.325,19.2,0.76,3.175], // Desk
  [19.175,-0.010000000000000009,2.52,19.724999999999998,0.89,2.98], // Chair
  [18.599999999999998,0,3.9750000000000005,19.2,0.76,4.825], // Desk
  [19.175,-0.010000000000000009,4.17,19.724999999999998,0.89,4.630000000000001], // Chair
  [18.599999999999998,0,5.624999999999999,19.2,0.76,6.474999999999999], // Desk
  [19.175,-0.010000000000000009,5.8199999999999985,19.724999999999998,0.89,6.279999999999999], // Chair
  [19.749999999999996,0,0.675,20.349999999999998,0.76,1.5250000000000001], // Desk
  [20.325,-0.010000000000000009,0.8700000000000001,20.874999999999996,0.89,1.33], // Chair
  [19.749999999999996,0,2.325,20.349999999999998,0.76,3.175], // Desk
  [20.325,-0.010000000000000009,2.52,20.874999999999996,0.89,2.98], // Chair
  [19.749999999999996,0,3.9750000000000005,20.349999999999998,0.76,4.825], // Desk
  [20.325,-0.010000000000000009,4.17,20.874999999999996,0.89,4.630000000000001], // Chair
  [19.749999999999996,0,5.624999999999999,20.349999999999998,0.76,6.474999999999999], // Desk
  [20.325,-0.010000000000000009,5.8199999999999985,20.874999999999996,0.89,6.279999999999999], // Chair
  [20.9,0,0.675,21.5,0.76,1.5250000000000001], // Desk
  [21.475,-0.010000000000000009,0.8700000000000001,22.025,0.89,1.33], // Chair
  [20.9,0,2.325,21.5,0.76,3.175], // Desk
  [21.475,-0.010000000000000009,2.52,22.025,0.89,2.98], // Chair
  [20.9,0,3.9750000000000005,21.5,0.76,4.825], // Desk
  [21.475,-0.010000000000000009,4.17,22.025,0.89,4.630000000000001], // Chair
  [20.9,0,5.624999999999999,21.5,0.76,6.474999999999999], // Desk
  [21.475,-0.010000000000000009,5.8199999999999985,22.025,0.89,6.279999999999999], // Chair
  [22.049999999999997,0,0.675,22.65,0.76,1.5250000000000001], // Desk
  [22.625,-0.010000000000000009,0.8700000000000001,23.174999999999997,0.89,1.33], // Chair
  [22.049999999999997,0,2.325,22.65,0.76,3.175], // Desk
  [22.625,-0.010000000000000009,2.52,23.174999999999997,0.89,2.98], // Chair
  [22.049999999999997,0,3.9750000000000005,22.65,0.76,4.825], // Desk
  [22.625,-0.010000000000000009,4.17,23.174999999999997,0.89,4.630000000000001], // Chair
  [22.049999999999997,0,5.624999999999999,22.65,0.76,6.474999999999999], // Desk
  [22.625,-0.010000000000000009,5.8199999999999985,23.174999999999997,0.89,6.279999999999999], // Chair
  [-22.975,3.6,2.7,-22.125,4.4,4.3], // Teacher desk
  [-23.58,3.6000000000000005,3.15,-22.92,4.62,3.85], // Upholstered chair
  [-21.400000000000002,3.6,0.675,-20.8,4.36,1.5250000000000001], // Desk
  [-20.825,3.59,0.8700000000000001,-20.275000000000002,4.49,1.33], // Chair
  [-21.400000000000002,3.6,2.325,-20.8,4.36,3.175], // Desk
  [-20.825,3.59,2.52,-20.275000000000002,4.49,2.98], // Chair
  [-21.400000000000002,3.6,3.9750000000000005,-20.8,4.36,4.825], // Desk
  [-20.825,3.59,4.17,-20.275000000000002,4.49,4.630000000000001], // Chair
  [-21.400000000000002,3.6,5.624999999999999,-20.8,4.36,6.474999999999999], // Desk
  [-20.825,3.59,5.8199999999999985,-20.275000000000002,4.49,6.279999999999999], // Chair
  [-20.250000000000004,3.6,0.675,-19.650000000000002,4.36,1.5250000000000001], // Desk
  [-19.675,3.59,0.8700000000000001,-19.125000000000004,4.49,1.33], // Chair
  [-20.250000000000004,3.6,2.325,-19.650000000000002,4.36,3.175], // Desk
  [-19.675,3.59,2.52,-19.125000000000004,4.49,2.98], // Chair
  [-20.250000000000004,3.6,3.9750000000000005,-19.650000000000002,4.36,4.825], // Desk
  [-19.675,3.59,4.17,-19.125000000000004,4.49,4.630000000000001], // Chair
  [-20.250000000000004,3.6,5.624999999999999,-19.650000000000002,4.36,6.474999999999999], // Desk
  [-19.675,3.59,5.8199999999999985,-19.125000000000004,4.49,6.279999999999999], // Chair
  [-19.1,3.6,0.675,-18.5,4.36,1.5250000000000001], // Desk
  [-18.525,3.59,0.8700000000000001,-17.975,4.49,1.33], // Chair
  [-19.1,3.6,2.325,-18.5,4.36,3.175], // Desk
  [-18.525,3.59,2.52,-17.975,4.49,2.98], // Chair
  [-19.1,3.6,3.9750000000000005,-18.5,4.36,4.825], // Desk
  [-18.525,3.59,4.17,-17.975,4.49,4.630000000000001], // Chair
  [-19.1,3.6,5.624999999999999,-18.5,4.36,6.474999999999999], // Desk
  [-18.525,3.59,5.8199999999999985,-17.975,4.49,6.279999999999999], // Chair
  [-17.950000000000003,3.6,0.675,-17.35,4.36,1.5250000000000001], // Desk
  [-17.375,3.59,0.8700000000000001,-16.825000000000003,4.49,1.33], // Chair
  [-17.950000000000003,3.6,2.325,-17.35,4.36,3.175], // Desk
  [-17.375,3.59,2.52,-16.825000000000003,4.49,2.98], // Chair
  [-17.950000000000003,3.6,3.9750000000000005,-17.35,4.36,4.825], // Desk
  [-17.375,3.59,4.17,-16.825000000000003,4.49,4.630000000000001], // Chair
  [-17.950000000000003,3.6,5.624999999999999,-17.35,4.36,6.474999999999999], // Desk
  [-17.375,3.59,5.8199999999999985,-16.825000000000003,4.49,6.279999999999999], // Chair
  [-14.975000000000001,3.6,2.7,-14.125,4.4,4.3], // Teacher desk
  [-15.58,3.6000000000000005,3.15,-14.92,4.62,3.85], // Upholstered chair
  [-13.4,3.6,0.675,-12.799999999999999,4.36,1.5250000000000001], // Desk
  [-12.825,3.59,0.8700000000000001,-12.274999999999999,4.49,1.33], // Chair
  [-13.4,3.6,2.325,-12.799999999999999,4.36,3.175], // Desk
  [-12.825,3.59,2.52,-12.274999999999999,4.49,2.98], // Chair
  [-13.4,3.6,3.9750000000000005,-12.799999999999999,4.36,4.825], // Desk
  [-12.825,3.59,4.17,-12.274999999999999,4.49,4.630000000000001], // Chair
  [-13.4,3.6,5.624999999999999,-12.799999999999999,4.36,6.474999999999999], // Desk
  [-12.825,3.59,5.8199999999999985,-12.274999999999999,4.49,6.279999999999999], // Chair
  [-12.25,3.6,0.675,-11.649999999999999,4.36,1.5250000000000001], // Desk
  [-11.674999999999999,3.59,0.8700000000000001,-11.124999999999998,4.49,1.33], // Chair
  [-12.25,3.6,2.325,-11.649999999999999,4.36,3.175], // Desk
  [-11.674999999999999,3.59,2.52,-11.124999999999998,4.49,2.98], // Chair
  [-12.25,3.6,3.9750000000000005,-11.649999999999999,4.36,4.825], // Desk
  [-11.674999999999999,3.59,4.17,-11.124999999999998,4.49,4.630000000000001], // Chair
  [-12.25,3.6,5.624999999999999,-11.649999999999999,4.36,6.474999999999999], // Desk
  [-11.674999999999999,3.59,5.8199999999999985,-11.124999999999998,4.49,6.279999999999999], // Chair
  [-11.100000000000001,3.6,0.675,-10.5,4.36,1.5250000000000001], // Desk
  [-10.525,3.59,0.8700000000000001,-9.975,4.49,1.33], // Chair
  [-11.100000000000001,3.6,2.325,-10.5,4.36,3.175], // Desk
  [-10.525,3.59,2.52,-9.975,4.49,2.98], // Chair
  [-11.100000000000001,3.6,3.9750000000000005,-10.5,4.36,4.825], // Desk
  [-10.525,3.59,4.17,-9.975,4.49,4.630000000000001], // Chair
  [-11.100000000000001,3.6,5.624999999999999,-10.5,4.36,6.474999999999999], // Desk
  [-10.525,3.59,5.8199999999999985,-9.975,4.49,6.279999999999999], // Chair
  [-9.950000000000001,3.6,0.675,-9.35,4.36,1.5250000000000001], // Desk
  [-9.375,3.59,0.8700000000000001,-8.825,4.49,1.33], // Chair
  [-9.950000000000001,3.6,2.325,-9.35,4.36,3.175], // Desk
  [-9.375,3.59,2.52,-8.825,4.49,2.98], // Chair
  [-9.950000000000001,3.6,3.9750000000000005,-9.35,4.36,4.825], // Desk
  [-9.375,3.59,4.17,-8.825,4.49,4.630000000000001], // Chair
  [-9.950000000000001,3.6,5.624999999999999,-9.35,4.36,6.474999999999999], // Desk
  [-9.375,3.59,5.8199999999999985,-8.825,4.49,6.279999999999999], // Chair
  [-6.975,3.6,2.7,-6.125,4.4,4.3], // Teacher desk
  [-7.58,3.6000000000000005,3.15,-6.92,4.62,3.85], // Upholstered chair
  [-5.3999999999999995,3.6,0.675,-4.8,4.36,1.5250000000000001], // Desk
  [-4.825,3.59,0.8700000000000001,-4.2749999999999995,4.49,1.33], // Chair
  [-5.3999999999999995,3.6,2.325,-4.8,4.36,3.175], // Desk
  [-4.825,3.59,2.52,-4.2749999999999995,4.49,2.98], // Chair
  [-5.3999999999999995,3.6,3.9750000000000005,-4.8,4.36,4.825], // Desk
  [-4.825,3.59,4.17,-4.2749999999999995,4.49,4.630000000000001], // Chair
  [-5.3999999999999995,3.6,5.624999999999999,-4.8,4.36,6.474999999999999], // Desk
  [-4.825,3.59,5.8199999999999985,-4.2749999999999995,4.49,6.279999999999999], // Chair
  [-4.25,3.6,0.675,-3.65,4.36,1.5250000000000001], // Desk
  [-3.675,3.59,0.8700000000000001,-3.125,4.49,1.33], // Chair
  [-4.25,3.6,2.325,-3.65,4.36,3.175], // Desk
  [-3.675,3.59,2.52,-3.125,4.49,2.98], // Chair
  [-4.25,3.6,3.9750000000000005,-3.65,4.36,4.825], // Desk
  [-3.675,3.59,4.17,-3.125,4.49,4.630000000000001], // Chair
  [-4.25,3.6,5.624999999999999,-3.65,4.36,6.474999999999999], // Desk
  [-3.675,3.59,5.8199999999999985,-3.125,4.49,6.279999999999999], // Chair
  [-3.0999999999999996,3.6,0.675,-2.5,4.36,1.5250000000000001], // Desk
  [-2.525,3.59,0.8700000000000001,-1.975,4.49,1.33], // Chair
  [-3.0999999999999996,3.6,2.325,-2.5,4.36,3.175], // Desk
  [-2.525,3.59,2.52,-1.975,4.49,2.98], // Chair
  [-3.0999999999999996,3.6,3.9750000000000005,-2.5,4.36,4.825], // Desk
  [-2.525,3.59,4.17,-1.975,4.49,4.630000000000001], // Chair
  [-3.0999999999999996,3.6,5.624999999999999,-2.5,4.36,6.474999999999999], // Desk
  [-2.525,3.59,5.8199999999999985,-1.975,4.49,6.279999999999999], // Chair
  [-1.95,3.6,0.675,-1.3499999999999999,4.36,1.5250000000000001], // Desk
  [-1.375,3.59,0.8700000000000001,-0.8249999999999998,4.49,1.33], // Chair
  [-1.95,3.6,2.325,-1.3499999999999999,4.36,3.175], // Desk
  [-1.375,3.59,2.52,-0.8249999999999998,4.49,2.98], // Chair
  [-1.95,3.6,3.9750000000000005,-1.3499999999999999,4.36,4.825], // Desk
  [-1.375,3.59,4.17,-0.8249999999999998,4.49,4.630000000000001], // Chair
  [-1.95,3.6,5.624999999999999,-1.3499999999999999,4.36,6.474999999999999], // Desk
  [-1.375,3.59,5.8199999999999985,-0.8249999999999998,4.49,6.279999999999999], // Chair
  [1.025,3.6,2.7,1.875,4.4,4.3], // Teacher desk
  [0.42,3.6000000000000005,3.15,1.08,4.62,3.85], // Upholstered chair
  [2.6,3.6,0.675,3.1999999999999997,4.36,1.5250000000000001], // Desk
  [3.175,3.59,0.8700000000000001,3.7249999999999996,4.49,1.33], // Chair
  [2.6,3.6,2.325,3.1999999999999997,4.36,3.175], // Desk
  [3.175,3.59,2.52,3.7249999999999996,4.49,2.98], // Chair
  [2.6,3.6,3.9750000000000005,3.1999999999999997,4.36,4.825], // Desk
  [3.175,3.59,4.17,3.7249999999999996,4.49,4.630000000000001], // Chair
  [2.6,3.6,5.624999999999999,3.1999999999999997,4.36,6.474999999999999], // Desk
  [3.175,3.59,5.8199999999999985,3.7249999999999996,4.49,6.279999999999999], // Chair
  [3.75,3.6,0.675,4.35,4.36,1.5250000000000001], // Desk
  [4.324999999999999,3.59,0.8700000000000001,4.875,4.49,1.33], // Chair
  [3.75,3.6,2.325,4.35,4.36,3.175], // Desk
  [4.324999999999999,3.59,2.52,4.875,4.49,2.98], // Chair
  [3.75,3.6,3.9750000000000005,4.35,4.36,4.825], // Desk
  [4.324999999999999,3.59,4.17,4.875,4.49,4.630000000000001], // Chair
  [3.75,3.6,5.624999999999999,4.35,4.36,6.474999999999999], // Desk
  [4.324999999999999,3.59,5.8199999999999985,4.875,4.49,6.279999999999999], // Chair
  [4.8999999999999995,3.6,0.675,5.499999999999999,4.36,1.5250000000000001], // Desk
  [5.474999999999999,3.59,0.8700000000000001,6.0249999999999995,4.49,1.33], // Chair
  [4.8999999999999995,3.6,2.325,5.499999999999999,4.36,3.175], // Desk
  [5.474999999999999,3.59,2.52,6.0249999999999995,4.49,2.98], // Chair
  [4.8999999999999995,3.6,3.9750000000000005,5.499999999999999,4.36,4.825], // Desk
  [5.474999999999999,3.59,4.17,6.0249999999999995,4.49,4.630000000000001], // Chair
  [4.8999999999999995,3.6,5.624999999999999,5.499999999999999,4.36,6.474999999999999], // Desk
  [5.474999999999999,3.59,5.8199999999999985,6.0249999999999995,4.49,6.279999999999999], // Chair
  [6.05,3.6,0.675,6.6499999999999995,4.36,1.5250000000000001], // Desk
  [6.624999999999999,3.59,0.8700000000000001,7.175,4.49,1.33], // Chair
  [6.05,3.6,2.325,6.6499999999999995,4.36,3.175], // Desk
  [6.624999999999999,3.59,2.52,7.175,4.49,2.98], // Chair
  [6.05,3.6,3.9750000000000005,6.6499999999999995,4.36,4.825], // Desk
  [6.624999999999999,3.59,4.17,7.175,4.49,4.630000000000001], // Chair
  [6.05,3.6,5.624999999999999,6.6499999999999995,4.36,6.474999999999999], // Desk
  [6.624999999999999,3.59,5.8199999999999985,7.175,4.49,6.279999999999999], // Chair
  [9.024999999999999,3.6,2.7,9.875,4.4,4.3], // Teacher desk
  [8.42,3.6000000000000005,3.15,9.08,4.62,3.85], // Upholstered chair
  [10.6,3.6,0.675,11.200000000000001,4.36,1.5250000000000001], // Desk
  [11.175,3.59,0.8700000000000001,11.725000000000001,4.49,1.33], // Chair
  [10.6,3.6,2.325,11.200000000000001,4.36,3.175], // Desk
  [11.175,3.59,2.52,11.725000000000001,4.49,2.98], // Chair
  [10.6,3.6,3.9750000000000005,11.200000000000001,4.36,4.825], // Desk
  [11.175,3.59,4.17,11.725000000000001,4.49,4.630000000000001], // Chair
  [10.6,3.6,5.624999999999999,11.200000000000001,4.36,6.474999999999999], // Desk
  [11.175,3.59,5.8199999999999985,11.725000000000001,4.49,6.279999999999999], // Chair
  [11.75,3.6,0.675,12.350000000000001,4.36,1.5250000000000001], // Desk
  [12.325000000000001,3.59,0.8700000000000001,12.875000000000002,4.49,1.33], // Chair
  [11.75,3.6,2.325,12.350000000000001,4.36,3.175], // Desk
  [12.325000000000001,3.59,2.52,12.875000000000002,4.49,2.98], // Chair
  [11.75,3.6,3.9750000000000005,12.350000000000001,4.36,4.825], // Desk
  [12.325000000000001,3.59,4.17,12.875000000000002,4.49,4.630000000000001], // Chair
  [11.75,3.6,5.624999999999999,12.350000000000001,4.36,6.474999999999999], // Desk
  [12.325000000000001,3.59,5.8199999999999985,12.875000000000002,4.49,6.279999999999999], // Chair
  [12.899999999999999,3.6,0.675,13.5,4.36,1.5250000000000001], // Desk
  [13.475,3.59,0.8700000000000001,14.025,4.49,1.33], // Chair
  [12.899999999999999,3.6,2.325,13.5,4.36,3.175], // Desk
  [13.475,3.59,2.52,14.025,4.49,2.98], // Chair
  [12.899999999999999,3.6,3.9750000000000005,13.5,4.36,4.825], // Desk
  [13.475,3.59,4.17,14.025,4.49,4.630000000000001], // Chair
  [12.899999999999999,3.6,5.624999999999999,13.5,4.36,6.474999999999999], // Desk
  [13.475,3.59,5.8199999999999985,14.025,4.49,6.279999999999999], // Chair
  [14.049999999999999,3.6,0.675,14.65,4.36,1.5250000000000001], // Desk
  [14.625,3.59,0.8700000000000001,15.175,4.49,1.33], // Chair
  [14.049999999999999,3.6,2.325,14.65,4.36,3.175], // Desk
  [14.625,3.59,2.52,15.175,4.49,2.98], // Chair
  [14.049999999999999,3.6,3.9750000000000005,14.65,4.36,4.825], // Desk
  [14.625,3.59,4.17,15.175,4.49,4.630000000000001], // Chair
  [14.049999999999999,3.6,5.624999999999999,14.65,4.36,6.474999999999999], // Desk
  [14.625,3.59,5.8199999999999985,15.175,4.49,6.279999999999999], // Chair
  [-22.975,7.2,2.7,-22.125,8,4.3], // Teacher desk
  [-23.58,7.2,3.15,-22.92,8.22,3.85], // Upholstered chair
  [-21.400000000000002,7.2,0.675,-20.8,7.96,1.5250000000000001], // Desk
  [-20.825,7.19,0.8700000000000001,-20.275000000000002,8.09,1.33], // Chair
  [-21.400000000000002,7.2,2.325,-20.8,7.96,3.175], // Desk
  [-20.825,7.19,2.52,-20.275000000000002,8.09,2.98], // Chair
  [-21.400000000000002,7.2,3.9750000000000005,-20.8,7.96,4.825], // Desk
  [-20.825,7.19,4.17,-20.275000000000002,8.09,4.630000000000001], // Chair
  [-21.400000000000002,7.2,5.624999999999999,-20.8,7.96,6.474999999999999], // Desk
  [-20.825,7.19,5.8199999999999985,-20.275000000000002,8.09,6.279999999999999], // Chair
  [-20.250000000000004,7.2,0.675,-19.650000000000002,7.96,1.5250000000000001], // Desk
  [-19.675,7.19,0.8700000000000001,-19.125000000000004,8.09,1.33], // Chair
  [-20.250000000000004,7.2,2.325,-19.650000000000002,7.96,3.175], // Desk
  [-19.675,7.19,2.52,-19.125000000000004,8.09,2.98], // Chair
  [-20.250000000000004,7.2,3.9750000000000005,-19.650000000000002,7.96,4.825], // Desk
  [-19.675,7.19,4.17,-19.125000000000004,8.09,4.630000000000001], // Chair
  [-20.250000000000004,7.2,5.624999999999999,-19.650000000000002,7.96,6.474999999999999], // Desk
  [-19.675,7.19,5.8199999999999985,-19.125000000000004,8.09,6.279999999999999], // Chair
  [-19.1,7.2,0.675,-18.5,7.96,1.5250000000000001], // Desk
  [-18.525,7.19,0.8700000000000001,-17.975,8.09,1.33], // Chair
  [-19.1,7.2,2.325,-18.5,7.96,3.175], // Desk
  [-18.525,7.19,2.52,-17.975,8.09,2.98], // Chair
  [-19.1,7.2,3.9750000000000005,-18.5,7.96,4.825], // Desk
  [-18.525,7.19,4.17,-17.975,8.09,4.630000000000001], // Chair
  [-19.1,7.2,5.624999999999999,-18.5,7.96,6.474999999999999], // Desk
  [-18.525,7.19,5.8199999999999985,-17.975,8.09,6.279999999999999], // Chair
  [-17.950000000000003,7.2,0.675,-17.35,7.96,1.5250000000000001], // Desk
  [-17.375,7.19,0.8700000000000001,-16.825000000000003,8.09,1.33], // Chair
  [-17.950000000000003,7.2,2.325,-17.35,7.96,3.175], // Desk
  [-17.375,7.19,2.52,-16.825000000000003,8.09,2.98], // Chair
  [-17.950000000000003,7.2,3.9750000000000005,-17.35,7.96,4.825], // Desk
  [-17.375,7.19,4.17,-16.825000000000003,8.09,4.630000000000001], // Chair
  [-17.950000000000003,7.2,5.624999999999999,-17.35,7.96,6.474999999999999], // Desk
  [-17.375,7.19,5.8199999999999985,-16.825000000000003,8.09,6.279999999999999], // Chair
  [-14.975000000000001,7.2,2.7,-14.125,8,4.3], // Teacher desk
  [-15.58,7.2,3.15,-14.92,8.22,3.85], // Upholstered chair
  [-13.4,7.2,0.675,-12.799999999999999,7.96,1.5250000000000001], // Desk
  [-12.825,7.19,0.8700000000000001,-12.274999999999999,8.09,1.33], // Chair
  [-13.4,7.2,2.325,-12.799999999999999,7.96,3.175], // Desk
  [-12.825,7.19,2.52,-12.274999999999999,8.09,2.98], // Chair
  [-13.4,7.2,3.9750000000000005,-12.799999999999999,7.96,4.825], // Desk
  [-12.825,7.19,4.17,-12.274999999999999,8.09,4.630000000000001], // Chair
  [-13.4,7.2,5.624999999999999,-12.799999999999999,7.96,6.474999999999999], // Desk
  [-12.825,7.19,5.8199999999999985,-12.274999999999999,8.09,6.279999999999999], // Chair
  [-12.25,7.2,0.675,-11.649999999999999,7.96,1.5250000000000001], // Desk
  [-11.674999999999999,7.19,0.8700000000000001,-11.124999999999998,8.09,1.33], // Chair
  [-12.25,7.2,2.325,-11.649999999999999,7.96,3.175], // Desk
  [-11.674999999999999,7.19,2.52,-11.124999999999998,8.09,2.98], // Chair
  [-12.25,7.2,3.9750000000000005,-11.649999999999999,7.96,4.825], // Desk
  [-11.674999999999999,7.19,4.17,-11.124999999999998,8.09,4.630000000000001], // Chair
  [-12.25,7.2,5.624999999999999,-11.649999999999999,7.96,6.474999999999999], // Desk
  [-11.674999999999999,7.19,5.8199999999999985,-11.124999999999998,8.09,6.279999999999999], // Chair
  [-11.100000000000001,7.2,0.675,-10.5,7.96,1.5250000000000001], // Desk
  [-10.525,7.19,0.8700000000000001,-9.975,8.09,1.33], // Chair
  [-11.100000000000001,7.2,2.325,-10.5,7.96,3.175], // Desk
  [-10.525,7.19,2.52,-9.975,8.09,2.98], // Chair
  [-11.100000000000001,7.2,3.9750000000000005,-10.5,7.96,4.825], // Desk
  [-10.525,7.19,4.17,-9.975,8.09,4.630000000000001], // Chair
  [-11.100000000000001,7.2,5.624999999999999,-10.5,7.96,6.474999999999999], // Desk
  [-10.525,7.19,5.8199999999999985,-9.975,8.09,6.279999999999999], // Chair
  [-9.950000000000001,7.2,0.675,-9.35,7.96,1.5250000000000001], // Desk
  [-9.375,7.19,0.8700000000000001,-8.825,8.09,1.33], // Chair
  [-9.950000000000001,7.2,2.325,-9.35,7.96,3.175], // Desk
  [-9.375,7.19,2.52,-8.825,8.09,2.98], // Chair
  [-9.950000000000001,7.2,3.9750000000000005,-9.35,7.96,4.825], // Desk
  [-9.375,7.19,4.17,-8.825,8.09,4.630000000000001], // Chair
  [-9.950000000000001,7.2,5.624999999999999,-9.35,7.96,6.474999999999999], // Desk
  [-9.375,7.19,5.8199999999999985,-8.825,8.09,6.279999999999999], // Chair
  [-6.975,7.2,2.7,-6.125,8,4.3], // Teacher desk
  [-7.58,7.2,3.15,-6.92,8.22,3.85], // Upholstered chair
  [-5.3999999999999995,7.2,0.675,-4.8,7.96,1.5250000000000001], // Desk
  [-4.825,7.19,0.8700000000000001,-4.2749999999999995,8.09,1.33], // Chair
  [-5.3999999999999995,7.2,2.325,-4.8,7.96,3.175], // Desk
  [-4.825,7.19,2.52,-4.2749999999999995,8.09,2.98], // Chair
  [-5.3999999999999995,7.2,3.9750000000000005,-4.8,7.96,4.825], // Desk
  [-4.825,7.19,4.17,-4.2749999999999995,8.09,4.630000000000001], // Chair
  [-5.3999999999999995,7.2,5.624999999999999,-4.8,7.96,6.474999999999999], // Desk
  [-4.825,7.19,5.8199999999999985,-4.2749999999999995,8.09,6.279999999999999], // Chair
  [-4.25,7.2,0.675,-3.65,7.96,1.5250000000000001], // Desk
  [-3.675,7.19,0.8700000000000001,-3.125,8.09,1.33], // Chair
  [-4.25,7.2,2.325,-3.65,7.96,3.175], // Desk
  [-3.675,7.19,2.52,-3.125,8.09,2.98], // Chair
  [-4.25,7.2,3.9750000000000005,-3.65,7.96,4.825], // Desk
  [-3.675,7.19,4.17,-3.125,8.09,4.630000000000001], // Chair
  [-4.25,7.2,5.624999999999999,-3.65,7.96,6.474999999999999], // Desk
  [-3.675,7.19,5.8199999999999985,-3.125,8.09,6.279999999999999], // Chair
  [-3.0999999999999996,7.2,0.675,-2.5,7.96,1.5250000000000001], // Desk
  [-2.525,7.19,0.8700000000000001,-1.975,8.09,1.33], // Chair
  [-3.0999999999999996,7.2,2.325,-2.5,7.96,3.175], // Desk
  [-2.525,7.19,2.52,-1.975,8.09,2.98], // Chair
  [-3.0999999999999996,7.2,3.9750000000000005,-2.5,7.96,4.825], // Desk
  [-2.525,7.19,4.17,-1.975,8.09,4.630000000000001], // Chair
  [-3.0999999999999996,7.2,5.624999999999999,-2.5,7.96,6.474999999999999], // Desk
  [-2.525,7.19,5.8199999999999985,-1.975,8.09,6.279999999999999], // Chair
  [-1.95,7.2,0.675,-1.3499999999999999,7.96,1.5250000000000001], // Desk
  [-1.375,7.19,0.8700000000000001,-0.8249999999999998,8.09,1.33], // Chair
  [-1.95,7.2,2.325,-1.3499999999999999,7.96,3.175], // Desk
  [-1.375,7.19,2.52,-0.8249999999999998,8.09,2.98], // Chair
  [-1.95,7.2,3.9750000000000005,-1.3499999999999999,7.96,4.825], // Desk
  [-1.375,7.19,4.17,-0.8249999999999998,8.09,4.630000000000001], // Chair
  [-1.95,7.2,5.624999999999999,-1.3499999999999999,7.96,6.474999999999999], // Desk
  [-1.375,7.19,5.8199999999999985,-0.8249999999999998,8.09,6.279999999999999], // Chair
  [1.025,7.2,2.7,1.875,8,4.3], // Teacher desk
  [0.42,7.2,3.15,1.08,8.22,3.85], // Upholstered chair
  [2.6,7.2,0.675,3.1999999999999997,7.96,1.5250000000000001], // Desk
  [3.175,7.19,0.8700000000000001,3.7249999999999996,8.09,1.33], // Chair
  [2.6,7.2,2.325,3.1999999999999997,7.96,3.175], // Desk
  [3.175,7.19,2.52,3.7249999999999996,8.09,2.98], // Chair
  [2.6,7.2,3.9750000000000005,3.1999999999999997,7.96,4.825], // Desk
  [3.175,7.19,4.17,3.7249999999999996,8.09,4.630000000000001], // Chair
  [2.6,7.2,5.624999999999999,3.1999999999999997,7.96,6.474999999999999], // Desk
  [3.175,7.19,5.8199999999999985,3.7249999999999996,8.09,6.279999999999999], // Chair
  [3.75,7.2,0.675,4.35,7.96,1.5250000000000001], // Desk
  [4.324999999999999,7.19,0.8700000000000001,4.875,8.09,1.33], // Chair
  [3.75,7.2,2.325,4.35,7.96,3.175], // Desk
  [4.324999999999999,7.19,2.52,4.875,8.09,2.98], // Chair
  [3.75,7.2,3.9750000000000005,4.35,7.96,4.825], // Desk
  [4.324999999999999,7.19,4.17,4.875,8.09,4.630000000000001], // Chair
  [3.75,7.2,5.624999999999999,4.35,7.96,6.474999999999999], // Desk
  [4.324999999999999,7.19,5.8199999999999985,4.875,8.09,6.279999999999999], // Chair
  [4.8999999999999995,7.2,0.675,5.499999999999999,7.96,1.5250000000000001], // Desk
  [5.474999999999999,7.19,0.8700000000000001,6.0249999999999995,8.09,1.33], // Chair
  [4.8999999999999995,7.2,2.325,5.499999999999999,7.96,3.175], // Desk
  [5.474999999999999,7.19,2.52,6.0249999999999995,8.09,2.98], // Chair
  [4.8999999999999995,7.2,3.9750000000000005,5.499999999999999,7.96,4.825], // Desk
  [5.474999999999999,7.19,4.17,6.0249999999999995,8.09,4.630000000000001], // Chair
  [4.8999999999999995,7.2,5.624999999999999,5.499999999999999,7.96,6.474999999999999], // Desk
  [5.474999999999999,7.19,5.8199999999999985,6.0249999999999995,8.09,6.279999999999999], // Chair
  [6.05,7.2,0.675,6.6499999999999995,7.96,1.5250000000000001], // Desk
  [6.624999999999999,7.19,0.8700000000000001,7.175,8.09,1.33], // Chair
  [6.05,7.2,2.325,6.6499999999999995,7.96,3.175], // Desk
  [6.624999999999999,7.19,2.52,7.175,8.09,2.98], // Chair
  [6.05,7.2,3.9750000000000005,6.6499999999999995,7.96,4.825], // Desk
  [6.624999999999999,7.19,4.17,7.175,8.09,4.630000000000001], // Chair
  [6.05,7.2,5.624999999999999,6.6499999999999995,7.96,6.474999999999999], // Desk
  [6.624999999999999,7.19,5.8199999999999985,7.175,8.09,6.279999999999999], // Chair
  [9.024999999999999,7.2,2.7,9.875,8,4.3], // Teacher desk
  [8.42,7.2,3.15,9.08,8.22,3.85], // Upholstered chair
  [10.6,7.2,0.675,11.200000000000001,7.96,1.5250000000000001], // Desk
  [11.175,7.19,0.8700000000000001,11.725000000000001,8.09,1.33], // Chair
  [10.6,7.2,2.325,11.200000000000001,7.96,3.175], // Desk
  [11.175,7.19,2.52,11.725000000000001,8.09,2.98], // Chair
  [10.6,7.2,3.9750000000000005,11.200000000000001,7.96,4.825], // Desk
  [11.175,7.19,4.17,11.725000000000001,8.09,4.630000000000001], // Chair
  [10.6,7.2,5.624999999999999,11.200000000000001,7.96,6.474999999999999], // Desk
  [11.175,7.19,5.8199999999999985,11.725000000000001,8.09,6.279999999999999], // Chair
  [11.75,7.2,0.675,12.350000000000001,7.96,1.5250000000000001], // Desk
  [12.325000000000001,7.19,0.8700000000000001,12.875000000000002,8.09,1.33], // Chair
  [11.75,7.2,2.325,12.350000000000001,7.96,3.175], // Desk
  [12.325000000000001,7.19,2.52,12.875000000000002,8.09,2.98], // Chair
  [11.75,7.2,3.9750000000000005,12.350000000000001,7.96,4.825], // Desk
  [12.325000000000001,7.19,4.17,12.875000000000002,8.09,4.630000000000001], // Chair
  [11.75,7.2,5.624999999999999,12.350000000000001,7.96,6.474999999999999], // Desk
  [12.325000000000001,7.19,5.8199999999999985,12.875000000000002,8.09,6.279999999999999], // Chair
  [12.899999999999999,7.2,0.675,13.5,7.96,1.5250000000000001], // Desk
  [13.475,7.19,0.8700000000000001,14.025,8.09,1.33], // Chair
  [12.899999999999999,7.2,2.325,13.5,7.96,3.175], // Desk
  [13.475,7.19,2.52,14.025,8.09,2.98], // Chair
  [12.899999999999999,7.2,3.9750000000000005,13.5,7.96,4.825], // Desk
  [13.475,7.19,4.17,14.025,8.09,4.630000000000001], // Chair
  [12.899999999999999,7.2,5.624999999999999,13.5,7.96,6.474999999999999], // Desk
  [13.475,7.19,5.8199999999999985,14.025,8.09,6.279999999999999], // Chair
  [14.049999999999999,7.2,0.675,14.65,7.96,1.5250000000000001], // Desk
  [14.625,7.19,0.8700000000000001,15.175,8.09,1.33], // Chair
  [14.049999999999999,7.2,2.325,14.65,7.96,3.175], // Desk
  [14.625,7.19,2.52,15.175,8.09,2.98], // Chair
  [14.049999999999999,7.2,3.9750000000000005,14.65,7.96,4.825], // Desk
  [14.625,7.19,4.17,15.175,8.09,4.630000000000001], // Chair
  [14.049999999999999,7.2,5.624999999999999,14.65,7.96,6.474999999999999], // Desk
  [14.625,7.19,5.8199999999999985,15.175,8.09,6.279999999999999], // Chair
  [-29.125,0,-9.025,-28.075000000000003,0.68,-6.975], // Infirmary bed
  [-26.525,0,-9.025,-25.475,0.68,-6.975], // Infirmary bed
  [-28.55,7.2,-18.825,-27.45,7.96,-17.175], // Desk
  [-27.474999999999998,7.19,-18.23,-26.925,8.09,-17.77], // Chair
  [-28.55,7.2,-16.225,-27.45,7.96,-14.575000000000001], // Desk
  [-27.474999999999998,7.19,-15.63,-26.925,8.09,-15.17], // Chair
  [-25.55,7.2,-18.825,-24.45,7.96,-17.175], // Desk
  [-24.474999999999998,7.19,-18.23,-23.925,8.09,-17.77], // Chair
  [-25.55,7.2,-16.225,-24.45,7.96,-14.575000000000001], // Desk
  [-24.474999999999998,7.19,-15.63,-23.925,8.09,-15.17], // Chair
  [-9.25,0,-43.625,-6.75,0.5,-43.175], // Gym bench
  [-5.25,0,-43.625,-2.75,0.5,-43.175], // Gym bench
  [-1.25,0,-43.625,1.25,0.5,-43.175], // Gym bench
  [-27.36,0,-9.41,-27.240000000000002,2.2,-9.29], // Privacy screen end
  [-24.959999999999997,0,-9.41,-24.84,2.2,-9.29], // Privacy screen end
  [-28.87,0,-9.88,-28.330000000000002,0.8,-9.42], // Bedside cabinet
  [-26.27,0,-9.88,-25.73,0.8,-9.42], // Bedside cabinet
  [-26.575,0,-11.85,-24.925,1.96,-11.229999999999999], // First-aid cupboard
  [-23.525000000000002,0,-10.635,-22.075,0.8,-9.865], // Nurse desk
  [-23.060000000000002,0,-11.31,-22.54,0.52,-10.790000000000001], // Health-room stool
  [-23.060000000000002,0,-9.56,-22.54,0.52,-9.040000000000001], // Health-room stool
  [-24.415000000000003,0,-10.915000000000001,-23.785,0.96,-10.385], // Dressing trolley
  [-21.905,0,-7.955,-21.335,2.16,-7.345000000000001], // Height and weight station
  [-2.95,4.08,-43.934999999999995,0.95,6.02,-43.695], // Main scoreboard fixed to gym north wall
  [-12.07,3.9700000000000006,-33.38,-11.925,4.74,-32.62], // West backboard shot clock
  [9.925,3.9700000000000006,-33.38,10.07,4.74,-32.62], // East backboard shot clock
  [11.729000000000001,1.1800000000000002,-35.79,11.865,1.42,-35.410000000000004], // Scoreboard wall control
  [-29.035,7.2,-6.199999999999999,-27.185,8.4,-4.16], // Music piano
  [-28.34207523757211,7.2,-6.8589120583712555,-27.43792476242789,7.76,-6.261087941628744], // Music piano bench
  [-29.35,7.2,-10.11,-26.55,7.98,-9.75], // Music music desk
  [-29.23,7.2,-10.595,-28.77,8.040000000000001,-10.105], // Music chair
  [-28.53,7.2,-10.595,-28.07,8.040000000000001,-10.105], // Music chair
  [-27.83,7.2,-10.595,-27.37,8.040000000000001,-10.105], // Music chair
  [-27.13,7.2,-10.595,-26.67,8.040000000000001,-10.105], // Music chair
  [-25.5,7.2,-10.11,-22.7,7.98,-9.75], // Music music desk
  [-25.38,7.2,-10.595,-24.919999999999998,8.040000000000001,-10.105], // Music chair
  [-24.68,7.2,-10.595,-24.22,8.040000000000001,-10.105], // Music chair
  [-23.98,7.2,-10.595,-23.52,8.040000000000001,-10.105], // Music chair
  [-23.28,7.2,-10.595,-22.82,8.040000000000001,-10.105], // Music chair
  [-29.35,7.2,-8.66,-26.55,7.98,-8.3], // Music music desk
  [-29.23,7.2,-9.145,-28.77,8.040000000000001,-8.655000000000001], // Music chair
  [-28.53,7.2,-9.145,-28.07,8.040000000000001,-8.655000000000001], // Music chair
  [-27.83,7.2,-9.145,-27.37,8.040000000000001,-8.655000000000001], // Music chair
  [-27.13,7.2,-9.145,-26.67,8.040000000000001,-8.655000000000001], // Music chair
  [-25.5,7.2,-8.66,-22.7,7.98,-8.3], // Music music desk
  [-25.38,7.2,-9.145,-24.919999999999998,8.040000000000001,-8.655000000000001], // Music chair
  [-24.68,7.2,-9.145,-24.22,8.040000000000001,-8.655000000000001], // Music chair
  [-23.98,7.2,-9.145,-23.52,8.040000000000001,-8.655000000000001], // Music chair
  [-23.28,7.2,-9.145,-22.82,8.040000000000001,-8.655000000000001], // Music chair
  [-29.35,7.2,-7.21,-26.55,7.98,-6.8500000000000005], // Music music desk
  [-29.23,7.2,-7.695,-28.77,8.040000000000001,-7.205], // Music chair
  [-28.53,7.2,-7.695,-28.07,8.040000000000001,-7.205], // Music chair
  [-27.83,7.2,-7.695,-27.37,8.040000000000001,-7.205], // Music chair
  [-27.13,7.2,-7.695,-26.67,8.040000000000001,-7.205], // Music chair
  [-25.5,7.2,-7.21,-22.7,7.98,-6.8500000000000005], // Music music desk
  [-25.38,7.2,-7.695,-24.919999999999998,8.040000000000001,-7.205], // Music chair
  [-24.68,7.2,-7.695,-24.22,8.040000000000001,-7.205], // Music chair
  [-23.98,7.2,-7.695,-23.52,8.040000000000001,-7.205], // Music chair
  [-23.28,7.2,-7.695,-22.82,8.040000000000001,-7.205], // Music chair
  [-26.060000000000002,7.2,-5.8999999999999995,-25.5,8.540000000000001,-5.38], // Music conductor stand
  [-24.9,7.2,-11.855,-22.8,9.38,-11.345], // Music sheet music cabinet
  [-27.185,7.2,-11.86,-25.615000000000002,8.24,-11.2], // Music percussion trolley
  [-22.45,7.2,-11.03,-21.810000000000002,8.14,-9.33], // Music xylophone
  [-22.455,7.2,-8.905000000000001,-21.884999999999998,8.120000000000001,-8.335], // Music snare stand
  [-22.395,7.2,-7.855,-21.845,8.56,-7.305], // Music cymbal stand
  [-29.635,7.2,-11.68,-29.085,8.72,-11.2], // Music guitar stand
  [-29.015,7.2,-11.68,-28.465,8.72,-11.2], // Music guitar stand
  [-28.21,7.2,-11.87,-27.45,8.6,-11.31], // Music spare stand rack
  [-25.134999999999998,7.2,-4.784999999999999,-24.564999999999998,8,-4.335], // Music metronome table
  [60.4,0,1.7200000000000002,62.699999999999996,2.12,2.3400000000000003], // Equipment: 01  BASKETBALL
  [63.1,0,1.7200000000000002,65.4,2.12,2.3400000000000003], // Equipment: 02  FOOTBALL
  [60.19,0,2.8449999999999998,60.769999999999996,1.84,4.455], // Equipment: baseball cabinet
  [60.22,0,4.735,60.78,1.14,5.505], // Equipment: bat stand
  [65.015,0,2.87,65.74499999999999,0.96,4.81], // Equipment: maintenance bench
  [64.895,0,5.08,65.50500000000001,0.92,5.380000000000001], // Equipment: pump
  [60.32,0,5.720000000000001,61.74,0.76,6.08], // Equipment: training kit
  [-10.8,0,8.81,-9.6,1.96,9.76], // Japanese drinks machine
  [-9.45,0,8.92,-9.02,0.78,9.36], // Bottle recycling bin
  [-22.11,0,12.89,-21.89,3.4,13.11], // Campus lamp post
  [-22.185,0,12.815,-21.815,0.15,13.185], // Campus lamp base
  [-10.11,0,12.89,-9.89,3.4,13.11], // Campus lamp post
  [-10.185,0,12.815,-9.815,0.15,13.185], // Campus lamp base
  [5.89,0,12.89,6.11,3.4,13.11], // Campus lamp post
  [5.815,0,12.815,6.185,0.15,13.185], // Campus lamp base
  [21.89,0,12.89,22.11,3.4,13.11], // Campus lamp post
  [21.815,0,12.815,22.185,0.15,13.185], // Campus lamp base
  [-15.11,0,-7.11,-14.89,3.4,-6.89], // Campus lamp post
  [-15.185,0,-7.185,-14.815,0.15,-6.815], // Campus lamp base
  [14.89,0,-7.11,15.11,3.4,-6.89], // Campus lamp post
  [14.815,0,-7.185,15.185,0.15,-6.815], // Campus lamp base
  [-15.11,0,-20.11,-14.89,3.4,-19.89], // Campus lamp post
  [-15.185,0,-20.185,-14.815,0.15,-19.815], // Campus lamp base
  [15.89,0,-20.11,16.11,3.4,-19.89], // Campus lamp post
  [15.815,0,-20.185,16.185,0.15,-19.815], // Campus lamp base
  [26.89,0.018,-6.36,27.11,3.4179999999999997,-6.14], // Campus lamp post
  [26.815,0.018,-6.435,27.185,0.16799999999999998,-6.065], // Campus lamp base
  [34.89,0.018,-6.36,35.11,3.4179999999999997,-6.14], // Campus lamp post
  [34.815,0.018,-6.435,35.185,0.16799999999999998,-6.065], // Campus lamp base
  [34.89,0.018,-30.11,35.11,3.4179999999999997,-29.89], // Campus lamp post
  [34.815,0.018,-30.185,35.185,0.16799999999999998,-29.815], // Campus lamp base
  [34.89,-0.05,-46.11,35.11,3.35,-45.89], // Campus lamp post
  [34.815,-0.05,-46.185,35.185,0.09999999999999999,-45.815], // Campus lamp base
  [68.89,-0.05,-3.11,69.11,3.35,-2.89], // Campus lamp post
  [68.815,-0.05,-3.185,69.185,0.09999999999999999,-2.815], // Campus lamp base
  [68.89,-0.05,-46.11,69.11,3.35,-45.89], // Campus lamp post
  [68.815,-0.05,-46.185,69.185,0.09999999999999999,-45.815], // Campus lamp base
  [-23.899999618530273,2.495,0.4349999999999999,-23.749999618530275,2.8049999999999997,0.8049999999999999], // Wall PA speaker
  [-15.899999618530273,2.495,0.4349999999999999,-15.749999618530275,2.8049999999999997,0.8049999999999999], // Wall PA speaker
  [-7.900000095367432,2.495,0.4349999999999999,-7.750000095367431,2.8049999999999997,0.8049999999999999], // Wall PA speaker
  [0.10000000149011613,2.495,0.4349999999999999,0.25000000149011614,2.8049999999999997,0.8049999999999999], // Wall PA speaker
  [8.100000381469727,2.495,0.4349999999999999,8.250000381469725,2.8049999999999997,0.8049999999999999], // Wall PA speaker
  [16.100000381469727,2.495,0.4349999999999999,16.250000381469725,2.8049999999999997,0.8049999999999999], // Wall PA speaker
  [-23.899999618530273,6.095,0.4349999999999999,-23.749999618530275,6.405,0.8049999999999999], // Wall PA speaker
  [-15.899999618530273,6.095,0.4349999999999999,-15.749999618530275,6.405,0.8049999999999999], // Wall PA speaker
  [-7.900000095367432,6.095,0.4349999999999999,-7.750000095367431,6.405,0.8049999999999999], // Wall PA speaker
  [0.10000000149011613,6.095,0.4349999999999999,0.25000000149011614,6.405,0.8049999999999999], // Wall PA speaker
  [8.100000381469727,6.095,0.4349999999999999,8.250000381469725,6.405,0.8049999999999999], // Wall PA speaker
  [16.100000381469727,6.095,0.4349999999999999,16.250000381469725,6.405,0.8049999999999999], // Wall PA speaker
  [-23.899999618530273,9.695,0.4349999999999999,-23.749999618530275,10.004999999999999,0.8049999999999999], // Wall PA speaker
  [-15.899999618530273,9.695,0.4349999999999999,-15.749999618530275,10.004999999999999,0.8049999999999999], // Wall PA speaker
  [-7.900000095367432,9.695,0.4349999999999999,-7.750000095367431,10.004999999999999,0.8049999999999999], // Wall PA speaker
  [0.10000000149011613,9.695,0.4349999999999999,0.25000000149011614,10.004999999999999,0.8049999999999999], // Wall PA speaker
  [8.100000381469727,9.695,0.4349999999999999,8.250000381469725,10.004999999999999,0.8049999999999999], // Wall PA speaker
  [16.100000381469727,9.695,0.4349999999999999,16.250000381469725,10.004999999999999,0.8049999999999999], // Wall PA speaker
  [-21.250000381469725,2.495,-5.625,-21.100000381469727,2.8049999999999997,-5.255000000000001], // Wall PA speaker
  [-21.250000381469725,2.495,-13.625000000000002,-21.100000381469727,2.8049999999999997,-13.255], // Wall PA speaker
  [-21.250000381469725,2.495,-23.465,-21.100000381469727,2.8049999999999997,-23.095000000000002], // Wall PA speaker
  [-21.250000381469725,2.495,-27.465,-21.100000381469727,2.8049999999999997,-27.095000000000002], // Wall PA speaker
  [-21.250000381469725,6.095,-5.625,-21.100000381469727,6.405,-5.255000000000001], // Wall PA speaker
  [-21.250000381469725,6.095,-13.625000000000002,-21.100000381469727,6.405,-13.255], // Wall PA speaker
  [-21.250000381469725,6.095,-23.465,-21.100000381469727,6.405,-23.095000000000002], // Wall PA speaker
  [-21.250000381469725,6.095,-27.465,-21.100000381469727,6.405,-27.095000000000002], // Wall PA speaker
  [-21.250000381469725,9.695,-5.625,-21.100000381469727,10.004999999999999,-5.255000000000001], // Wall PA speaker
  [-21.250000381469725,9.695,-13.625000000000002,-21.100000381469727,10.004999999999999,-13.255], // Wall PA speaker
  [-21.250000381469725,9.695,-23.465,-21.100000381469727,10.004999999999999,-23.095000000000002], // Wall PA speaker
  [-21.250000381469725,9.695,-27.465,-21.100000381469727,10.004999999999999,-27.095000000000002], // Wall PA speaker
  [-13.859999656677246,2.495,-40.58500000000001,-13.709999656677248,2.8049999999999997,-40.215], // Wall PA speaker
  [60.099998474121094,2.4050000000000002,2.215,60.2499984741211,2.715,2.585], // Wall PA speaker
  [-22.025,2.495,-3.9000000953674316,-21.655,2.8049999999999997,-3.7500000953674313], // Wall PA speaker
  [-8.104999999999999,2.495,-3.9000000953674316,-7.734999999999999,2.8049999999999997,-3.7500000953674313], // Wall PA speaker
  [1.975,2.495,-3.9000000953674316,2.345,2.8049999999999997,-3.7500000953674313], // Wall PA speaker
  [15.894999999999998,2.495,-3.9000000953674316,16.264999999999997,2.8049999999999997,-3.7500000953674313], // Wall PA speaker
  [-20.899999618530273,2.495,-26.025,-20.749999618530275,2.8049999999999997,-25.655], // Wall PA speaker
  [-20.899999618530273,2.495,-14.025000000000002,-20.749999618530275,2.8049999999999997,-13.655000000000001], // Wall PA speaker
  [-22.025,6.095,-3.9000000953674316,-21.655,6.405,-3.7500000953674313], // Wall PA speaker
  [-8.104999999999999,6.095,-3.9000000953674316,-7.734999999999999,6.405,-3.7500000953674313], // Wall PA speaker
  [7.735,6.095,-3.9000000953674316,8.105,6.405,-3.7500000953674313], // Wall PA speaker
  [15.894999999999998,6.095,-3.9000000953674316,16.264999999999997,6.405,-3.7500000953674313], // Wall PA speaker
  [-20.899999618530273,6.095,-26.025,-20.749999618530275,6.405,-25.655], // Wall PA speaker
  [-20.899999618530273,6.095,-14.025000000000002,-20.749999618530275,6.405,-13.655000000000001], // Wall PA speaker
  [-22.025,9.695,-3.9000000953674316,-21.655,10.004999999999999,-3.7500000953674313], // Wall PA speaker
  [-8.104999999999999,9.695,-3.9000000953674316,-7.734999999999999,10.004999999999999,-3.7500000953674313], // Wall PA speaker
  [7.735,9.695,-3.9000000953674316,8.105,10.004999999999999,-3.7500000953674313], // Wall PA speaker
  [15.894999999999998,9.695,-3.9000000953674316,16.264999999999997,10.004999999999999,-3.7500000953674313], // Wall PA speaker
  [-20.899999618530273,9.695,-26.025,-20.749999618530275,10.004999999999999,-25.655], // Wall PA speaker
  [-20.899999618530273,9.695,-14.025000000000002,-20.749999618530275,10.004999999999999,-13.655000000000001], // Wall PA speaker
  [-23.899999618530273,1.4000000000000001,0.04999999999999993,-23.749999618530275,2.2600000000000002,1.19], // Wall notice board
  [-15.899999618530273,1.4000000000000001,0.04999999999999993,-15.749999618530275,2.2600000000000002,1.19], // Wall notice board
  [-7.900000095367432,1.4000000000000001,0.04999999999999993,-7.750000095367431,2.2600000000000002,1.19], // Wall notice board
  [0.10000000149011613,1.4000000000000001,0.04999999999999993,0.25000000149011614,2.2600000000000002,1.19], // Wall notice board
  [8.100000381469727,1.4000000000000001,0.04999999999999993,8.250000381469725,2.2600000000000002,1.19], // Wall notice board
  [16.100000381469727,1.4000000000000001,0.04999999999999993,16.250000381469725,2.2600000000000002,1.19], // Wall notice board
  [-23.899999618530273,5,0.04999999999999993,-23.749999618530275,5.859999999999999,1.19], // Wall notice board
  [-15.899999618530273,5,0.04999999999999993,-15.749999618530275,5.859999999999999,1.19], // Wall notice board
  [-7.900000095367432,5,0.04999999999999993,-7.750000095367431,5.859999999999999,1.19], // Wall notice board
  [0.10000000149011613,5,0.04999999999999993,0.25000000149011614,5.859999999999999,1.19], // Wall notice board
  [8.100000381469727,5,0.04999999999999993,8.250000381469725,5.859999999999999,1.19], // Wall notice board
  [16.100000381469727,5,0.04999999999999993,16.250000381469725,5.859999999999999,1.19], // Wall notice board
  [-23.899999618530273,8.600000000000001,0.04999999999999993,-23.749999618530275,9.46,1.19], // Wall notice board
  [-15.899999618530273,8.600000000000001,0.04999999999999993,-15.749999618530275,9.46,1.19], // Wall notice board
  [-7.900000095367432,8.600000000000001,0.04999999999999993,-7.750000095367431,9.46,1.19], // Wall notice board
  [0.10000000149011613,8.600000000000001,0.04999999999999993,0.25000000149011614,9.46,1.19], // Wall notice board
  [8.100000381469727,8.600000000000001,0.04999999999999993,8.250000381469725,9.46,1.19], // Wall notice board
  [16.100000381469727,8.600000000000001,0.04999999999999993,16.250000381469725,9.46,1.19], // Wall notice board
  [-28.950000000000003,1.4000000000000001,-11.899999618530273,-27.810000000000002,2.2600000000000002,-11.749999618530275], // Wall notice board
  [-23.19,1.4000000000000001,-12.250000381469725,-22.05,2.2600000000000002,-12.100000381469727], // Wall notice board
  [-28.950000000000003,5,-19.899999618530273,-27.810000000000002,5.859999999999999,-19.749999618530275], // Wall notice board
  [-28.950000000000003,8.600000000000001,-19.899999618530273,-27.810000000000002,9.46,-19.749999618530275], // Wall notice board
  [-13.859999656677246,1.4000000000000001,-40.970000000000006,-13.709999656677248,2.2600000000000002,-39.830000000000005], // Wall notice board
  [60.099998474121094,1.4000000000000001,5.03,60.2499984741211,2.2600000000000002,6.170000000000001], // Wall notice board
  [-24,-0.26,-4,24,0,8], // Floor slab
  [-24,3.34,-4,24,3.6,8], // Floor slab
  [-24,6.94,-4,24,7.2,8], // Floor slab
  [-30,-0.26,-28,-18,0,-4], // West wing slab
  [-30,3.34,-28,-18,3.6,-4], // West wing slab
  [-30,6.94,-28,-18,7.2,-4], // West wing slab
  [-30,-0.26,-1,-24,0,8], // Stair foundation
  [24,-0.26,-1,30,0,8], // Stair foundation
  [-14,-0.26,-44,12,0,-24], // Gym slab
  [-18,-0.24,-28,-14,0,-25], // Gym bridge
  [7.35,0,-40.75,9.15,0.175,-40.45], // Stage step
  [7.35,0,-41.05,9.15,0.35,-40.75], // Stage step
  [7.35,0,-41.35,9.15,0.525,-41.05], // Stage step
  [7.35,0,-41.65,9.15,0.7,-41.35], // Stage step
  [7.5,0,-43.85,9.15,0.7,-41.65], // Stage stair landing
  [-24,10.54,-4,24,10.8,8], // Main roof
  [-30,10.54,-28,-18,10.8,-4], // Wing roof
  [-12.86,10.8,3.29,-11.14,10.86,4.71], // Ventilation service pad
  [-8.86,10.8,3.29,-7.14,10.86,4.71], // Ventilation service pad
  [-66,-0.55,-62,74,-0.05,36], // Campus ground
  [-35,-0.064,8,35,0,20], // Arrival paving
  [-18,-0.07,-24,20,0,-4], // Courtyard paving
  [37,-0.07,-48.5,67,0,0.5], // Sports ground
  [64.075,0,-9.9,66.425,0.028,-4.1], // Jump sand
  [60,-0.1,1.5,66,0,6.5], // Equipment shed slab
  [20,-0.03,-7.5,40,0.018,-5], // Sports approach walkway
  [34,-0.03,-44,37.5,0.018,-7.5], // Sports side walkway
  [38.5,0.12,-10.4,39.3,1.16,-8.2], // Dynamic fixture 0
  [-7.92,0.07500000000000007,20.9,-4.040000000000001,2.025,21.1], // Dynamic fixture 1
  [-3.96,0.07500000000000007,20.9,-0.08000000000000007,2.025,21.1], // Dynamic fixture 2
  [-12.62,0.050000000000000044,7.2875,-11.38,0.75,7.3625], // Dynamic fixture 3
  [3.38,0.050000000000000044,7.2875,4.62,0.75,7.3625], // Dynamic fixture 4
  [11.38,0.050000000000000044,7.2875,12.62,0.75,7.3625], // Dynamic fixture 5
  [19.38,0.050000000000000044,7.2875,20.62,0.75,7.3625], // Dynamic fixture 6
  [-20.62,3.65,7.2875,-19.38,4.35,7.3625], // Dynamic fixture 7
  [-12.62,3.65,7.2875,-11.38,4.35,7.3625], // Dynamic fixture 8
  [-4.62,3.65,7.2875,-3.38,4.35,7.3625], // Dynamic fixture 9
  [3.38,3.65,7.2875,4.62,4.35,7.3625], // Dynamic fixture 10
  [11.38,3.65,7.2875,12.62,4.35,7.3625], // Dynamic fixture 11
  [-20.62,7.250000000000001,7.2875,-19.38,7.95,7.3625], // Dynamic fixture 12
  [-12.62,7.250000000000001,7.2875,-11.38,7.95,7.3625], // Dynamic fixture 13
  [-4.62,7.250000000000001,7.2875,-3.38,7.95,7.3625], // Dynamic fixture 14
  [3.38,7.250000000000001,7.2875,4.62,7.95,7.3625], // Dynamic fixture 15
  [11.38,7.250000000000001,7.2875,12.62,7.95,7.3625], // Dynamic fixture 16
  [-7.124,0.11500000000000002,6.14,-7.077,0.44500000000000006,6.86], // Dynamic fixture 17
  [-7.124,0.11500000000000002,5.319999999999999,-7.077,0.44500000000000006,6.04], // Dynamic fixture 18
  [-7.124,0.11500000000000002,4.5,-7.077,0.44500000000000006,5.220000000000001], // Dynamic fixture 19
  [-7.124,0.11500000000000002,3.68,-7.077,0.44500000000000006,4.4], // Dynamic fixture 20
  [-7.124,0.11500000000000002,2.8600000000000003,-7.077,0.44500000000000006,3.58], // Dynamic fixture 21
  [-7.124,0.11500000000000002,2.0400000000000005,-7.077,0.44500000000000006,2.7600000000000002], // Dynamic fixture 22
  [-7.124,0.11500000000000002,1.2200000000000002,-7.077,0.44500000000000006,1.94], // Dynamic fixture 23
  [-7.124,0.515,6.14,-7.077,0.8450000000000001,6.86], // Dynamic fixture 24
  [-7.124,0.515,5.319999999999999,-7.077,0.8450000000000001,6.04], // Dynamic fixture 25
  [-7.124,0.515,4.5,-7.077,0.8450000000000001,5.220000000000001], // Dynamic fixture 26
  [-7.124,0.515,3.68,-7.077,0.8450000000000001,4.4], // Dynamic fixture 27
  [-7.124,0.515,2.8600000000000003,-7.077,0.8450000000000001,3.58], // Dynamic fixture 28
  [-7.124,0.515,2.0400000000000005,-7.077,0.8450000000000001,2.7600000000000002], // Dynamic fixture 29
  [-7.124,0.515,1.2200000000000002,-7.077,0.8450000000000001,1.94], // Dynamic fixture 30
  [-7.124,0.915,6.14,-7.077,1.245,6.86], // Dynamic fixture 31
  [-7.124,0.915,5.319999999999999,-7.077,1.245,6.04], // Dynamic fixture 32
  [-7.124,0.915,4.5,-7.077,1.245,5.220000000000001], // Dynamic fixture 33
  [-7.124,0.915,3.68,-7.077,1.245,4.4], // Dynamic fixture 34
  [-7.124,0.915,2.8600000000000003,-7.077,1.245,3.58], // Dynamic fixture 35
  [-7.124,0.915,2.0400000000000005,-7.077,1.245,2.7600000000000002], // Dynamic fixture 36
  [-7.124,0.915,1.2200000000000002,-7.077,1.245,1.94], // Dynamic fixture 37
  [-7.124,1.3150000000000002,6.14,-7.077,1.6450000000000002,6.86], // Dynamic fixture 38
  [-7.124,1.3150000000000002,5.319999999999999,-7.077,1.6450000000000002,6.04], // Dynamic fixture 39
  [-7.124,1.3150000000000002,4.5,-7.077,1.6450000000000002,5.220000000000001], // Dynamic fixture 40
  [-7.124,1.3150000000000002,3.68,-7.077,1.6450000000000002,4.4], // Dynamic fixture 41
  [-7.124,1.3150000000000002,2.8600000000000003,-7.077,1.6450000000000002,3.58], // Dynamic fixture 42
  [-7.124,1.3150000000000002,2.0400000000000005,-7.077,1.6450000000000002,2.7600000000000002], // Dynamic fixture 43
  [-7.124,1.3150000000000002,1.2200000000000002,-7.077,1.6450000000000002,1.94], // Dynamic fixture 44
  [-0.923,0.11500000000000002,6.14,-0.876,0.44500000000000006,6.86], // Dynamic fixture 45
  [-0.923,0.11500000000000002,5.319999999999999,-0.876,0.44500000000000006,6.04], // Dynamic fixture 46
  [-0.923,0.11500000000000002,4.5,-0.876,0.44500000000000006,5.220000000000001], // Dynamic fixture 47
  [-0.923,0.11500000000000002,3.68,-0.876,0.44500000000000006,4.4], // Dynamic fixture 48
  [-0.923,0.11500000000000002,2.8600000000000003,-0.876,0.44500000000000006,3.58], // Dynamic fixture 49
  [-0.923,0.11500000000000002,2.0400000000000005,-0.876,0.44500000000000006,2.7600000000000002], // Dynamic fixture 50
  [-0.923,0.11500000000000002,1.2200000000000002,-0.876,0.44500000000000006,1.94], // Dynamic fixture 51
  [-0.923,0.515,6.14,-0.876,0.8450000000000001,6.86], // Dynamic fixture 52
  [-0.923,0.515,5.319999999999999,-0.876,0.8450000000000001,6.04], // Dynamic fixture 53
  [-0.923,0.515,4.5,-0.876,0.8450000000000001,5.220000000000001], // Dynamic fixture 54
  [-0.923,0.515,3.68,-0.876,0.8450000000000001,4.4], // Dynamic fixture 55
  [-0.923,0.515,2.8600000000000003,-0.876,0.8450000000000001,3.58], // Dynamic fixture 56
  [-0.923,0.515,2.0400000000000005,-0.876,0.8450000000000001,2.7600000000000002], // Dynamic fixture 57
  [-0.923,0.515,1.2200000000000002,-0.876,0.8450000000000001,1.94], // Dynamic fixture 58
  [-0.923,0.915,6.14,-0.876,1.245,6.86], // Dynamic fixture 59
  [-0.923,0.915,5.319999999999999,-0.876,1.245,6.04], // Dynamic fixture 60
  [-0.923,0.915,4.5,-0.876,1.245,5.220000000000001], // Dynamic fixture 61
  [-0.923,0.915,3.68,-0.876,1.245,4.4], // Dynamic fixture 62
  [-0.923,0.915,2.8600000000000003,-0.876,1.245,3.58], // Dynamic fixture 63
  [-0.923,0.915,2.0400000000000005,-0.876,1.245,2.7600000000000002], // Dynamic fixture 64
  [-0.923,0.915,1.2200000000000002,-0.876,1.245,1.94], // Dynamic fixture 65
  [-0.923,1.3150000000000002,6.14,-0.876,1.6450000000000002,6.86], // Dynamic fixture 66
  [-0.923,1.3150000000000002,5.319999999999999,-0.876,1.6450000000000002,6.04], // Dynamic fixture 67
  [-0.923,1.3150000000000002,4.5,-0.876,1.6450000000000002,5.220000000000001], // Dynamic fixture 68
  [-0.923,1.3150000000000002,3.68,-0.876,1.6450000000000002,4.4], // Dynamic fixture 69
  [-0.923,1.3150000000000002,2.8600000000000003,-0.876,1.6450000000000002,3.58], // Dynamic fixture 70
  [-0.923,1.3150000000000002,2.0400000000000005,-0.876,1.6450000000000002,2.7600000000000002], // Dynamic fixture 71
  [-0.923,1.3150000000000002,1.2200000000000002,-0.876,1.6450000000000002,1.94], // Dynamic fixture 72
  [-300,-1.56,-300,300,-0.56,300], // Outer campus ground
]
