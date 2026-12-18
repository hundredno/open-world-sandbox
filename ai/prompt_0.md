

Create a 3d open world sandbox game, that follows this storyline: you are whoever you want to be. at the start you can type in your own name and what you look like. You start in a run-down apartment building, with 1000 coins snd some basic furniture. at the start you also choose where to start in from the options of Sydney, Melbourne, Perth, Adelaide or Hobart. You live out a life in the starting city, get a job, invest, earn money basically do anything you could do in real life, and the game responds acordingly, for example, you break a law, you get fined but that's if you get caught, caught speeding? they send an actual letter to you virtual in game postbox, you can punch the post person in the face before they put the letter in the box and it won't show up. you can go to university, TAFE and get a degree or PHD. you can do anything basically. also drive a car. you can buy clothes, move to the country side start a farm. sell things for profit, you can go on the run and anything. but nothing inapropriate.


# General

- Loading page and pause screen should have 
    - a "fork me on github" link to encourage adaptation
    - a link to "more games on [Maize.Live](https://maize.live)"
- For now, the project should be deployed as a static website
- Prepare the project to deploy on cloudflare using wrangler with preview url = false
- Show the game's version in an unused corner of the game. 
    - template: "v.<first 4 letters of the deployed git commit>"
- If the project allows, use responsive design and make sure to use the full screen on both PC and mobile with different screen sizes and aspect ratio 
    - mobile: mid-game, transition between horizontal and vertical screen should work without incorrect scaling
    - mobile: if possible, should prevent touch-based zooms that the user can't zoom back out
- Should write scripts to play the game as a human player
    - make sure the game is balanced and fun for a human player
    - record the gameplay for reference but don't commit the recordings
    - use this to improve the gameplay and reduce bugs
- Add a link to download the entire game as a single html file to play offline



# Choice of technology

- If 3D rendering is needed, use [three.js](https://threejs.org/), unless stated otherwise
- If multiplayer is needed, use [p3p2](https://p3p2.me), unless stated otherwise
- If a Physics engine is needed, decide on what's best


