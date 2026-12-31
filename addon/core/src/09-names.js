// Built-in name lists.
// Copied unchanged from the browser app (app.js) unless a comment says "Changed for the add-ons".


// Common given names and surnames reflecting a diverse US school population, written in
// lowercase without accents. These are lists of names, not people.
// 1133 first names
const NAME_LIST_FIRST = new Set((
  'aaliyah aarav aaron abby abdiel abdul abdullah abel abena abigail abraham abril ada adaeze adam adan ' +
  'addison adebayo adele adeline adeola aditi aditya adrian adriana adrianna adriel ahmad ahmed ahn aidan aiden ' +
  'aileen aisha aissatou aiyana akash akeem akira alan alana alani alayna albert alberto alden alec alejandra ' +
  'alejandro alessandra alex alexa alexander alexandra alexandria alexia alexis alfonso alfredo ali alice alicia alina alisha ' +
  'alison alissa aliyah allen allison alma alondra alyssa amadou amanda amani amara amari amaya amber amelia ' +
  'amina aminata amir amira amy ana anahi analia ananya anastasia anaya anderson andre andrea andres andrew ' +
  'andy angel angela angelica angelina angelo anika anil anita anjali ann anna annabelle annie anthony antoine ' +
  'antonio anya april arabella araceli aracely archer ariana ariel arjun armando arnav aron arturo aryan asher ' +
  'ashley ashton asia aspen athena aubree aubrey audrey august augustus aurora austin autumn ava avery axel ' +
  'aya ayaan ayanna ayden ayesha ayush azalea bailey bao barbara barrett beatrice beatriz beau bella ben ' +
  'benjamin bennett bianca bilal binh blake blessing bobby bonnie bradley brady brandon braxton brayden brenda brendan ' +
  'brenna brian briana brianna bridget brielle brittany brody brooke brooklyn bruce bruno bryan bryce brylee bryson ' +
  'byron cade caden caitlyn caleb callie calvin camden cameron camila camille camilo camryn candace cara carl ' +
  'carla carlos carly carmen carolina caroline carson carter casey cassandra cassidy catalina catherine cayden cecilia cedric ' +
  'celeste cesar chance chandler charlene charles charlie charlotte chase chelsea chen cheyenne chidi chinedu chioma chloe ' +
  'chris christian christina christopher ciara ciaran cindy claire clara clarence clarissa claudia clayton clint cody colby ' +
  'cole colin colton connor conrad consuelo cooper cora corey cristian cristina cruz crystal cuong curtis cynthia ' +
  'cyrus dahlia daisy dakota dalia dallas damian damien damon dana daniel daniela danielle danny dante daphne ' +
  'darius darnell darren david dawson dayana dean deandre deborah declan deepa deja delaney delilah demetrius denise ' +
  'denisha denzel derek derrick desiree destiny devansh devin devon dexter diamond diana diego dillon divya dmitri ' +
  'dominic dominique donovan dorothy douglas drake duc dulce dung dylan eamon easton eden edgar edith eduardo ' +
  'edward edwin elaine eleanor elena eli elias elijah elisa elise eliza elizabeth ella elliana ellie elliot ' +
  'elliott eloise elsa ember emeka emerson emery emilia emiliano emilio emily emma emmanuel emmett enrique eric ' +
  'erica erik erin ernesto esme esmeralda esperanza esteban estelle esther estrella ethan eun eva evan evangeline ' +
  'evelyn everett ezekiel ezra fabian fadi faith fang farah farid fatima fatimah fatou fausto felicity felipe ' +
  'felix fernanda fernando finley finn fiona fletcher folake francesca francisco frankie freddy frederick freya gabriel gabriela ' +
  'gabriella gael gage garrett gavin gemma genesis genevieve george georgia gerald gerardo giana gianna gideon gilbert ' +
  'gillian gina giovanni giselle gloria gonzalo grace gracie graciela graham grant grayson gregory greta griffin guadalupe ' +
  'guillermo gustavo gwendolyn hadi hadley hai hailey hala haley hamza hana hanh hannah harley harmony harper ' +
  'harrison harry haruto harvey hassan hayden hazel heather hector heidi helen henry hezekiah hiba hieu hina ' +
  'hoa holly hong hope hudson hugo hui hung hunter huong hye ian ibrahim ifeoma ignacio igor ' +
  'imani india ingrid irene iris isaac isabel isabella isabelle isaiah ishaan ishita isla ismael israel itzayana ' +
  'itzel ivan ivy jabari jace jacinto jack jackson jacob jacqueline jada jaden jadyn jaime jake jakob ' +
  'jalen jamal james jamie jamila jamison jana janae jane janelle janessa janet janiya jared jasmine jason ' +
  'jasper javier jaxon jaxson jay jayden jayla jaylen jaylin jayson jazmin jean jeffrey jenna jennifer jeremiah ' +
  'jeremy jermaine jerome jesse jessica jesus ji jian jie jillian jimena jimmy jin joanna joaquin jocelyn ' +
  'joel joey johan john johnny jonah jonathan joon jordan jordyn jorge jose josefina joseph josephine joshua ' +
  'josiah josie journey joy juan juanita jude judith julia julian juliana julie juliet julio julius jun ' +
  'june justice justin kade kai kaia kaiden kailey kaitlyn kaito kalani kaleb kali kamari kamila kara ' +
  'kareem karen karim karina karla karter kasey kassandra kate katelyn katherine kathleen kathryn katie katya kavya ' +
  'kayden kayla kaylee keanu keegan keith kelly kelsey kendall kendra kenji kennedy kenneth kenta kenzie kevin ' +
  'khadija khaled khalil khanh kiara kimberly king kingston kira koa kobe kofi krish krishna kristen kwabena ' +
  'kwame kyla kyle kylie kyra kyung lachlan laila lainey lakshmi lamar lan lana lance landon laura ' +
  'lauren layal layla leah leen lei leila leilani leland lena leo leon leonardo leslie leticia levi ' +
  'lexi li liam lila liliana lillian lily lin lina lincoln linda lindsey ling linh lionel logan ' +
  'lola london long lorenzo louis luca lucas lucia lucy luis luka luke luna lupita lydia lyla ' +
  'mackenzie maddox madeline madelyn madison mae maggie mahina mahmoud mai makana makayla malachi malcolm malia malik ' +
  'mallory manuel mara marco marcus margaret maria mariah mariam mariama mariana marie mario marisela marisol marissa ' +
  'mark marley marquis martin marvin mary mason mateo matthew maurice max maximo maxwell maya mckenzie meera ' +
  'megan mei melanie melissa melody mercedes meredith mia micah michael michelle miguel mikayla mikhail mila milagros ' +
  'miles min ming minh mio miranda miriam mohamed mohammed molly monica morgan moses moussa muhammad mustafa ' +
  'my mya myles na nadia nam naomi nasir natalia natalie natasha nathan nathaniel nayeli neha nehemiah ' +
  'nevaeh ngoc nguyet nia niamh nicholas nicole nikhil nina nkechi noah noel noelani nolan nora norah ' +
  'nour nova oakley obinna octavio oisin oksana olga oliver olivia oluwaseun omar orion oscar ousmane owen ' +
  'padraig paige paisley paloma pamela paola parker patricia patrick paul paula payton pedro penelope peter peyton ' +
  'philip phoenix phuong ping piper pooja pranav precious presley preston priscilla priya qiang quang quentin quinn ' +
  'rachel rafael rahul raiden raj rajesh rami ramon randy rania raquel raul raven ravi ray rayan ' +
  'raymond reagan rebecca reem reese regina reid remy ren renee reuben rhys ricardo richard riku riley ' +
  'river robert roberto robin rocco rocio rodrigo rohan roman romeo ronald rosa rosalie rosario rose rowan ' +
  'ruby rudy rui russell ruth ryan ryder rylee saanvi sabrina sadie sakura salim salma salvador samantha ' +
  'samara sami samir samuel sandra sanjay santiago santino sara sarah sasha savannah sawyer scarlett sean sebastian ' +
  'selena seo serena sergei sergio seth seung shane shania shawn shelby shreya siddharth sienna sierra silas ' +
  'simon simone siobhan skylar sneha sofia soledad soo sophia sophie sora spencer stella stephanie stephen sterling ' +
  'steven summer sung suresh svetlana sydney sylvia tabitha talia tamara tanner tanvi tao tariq tatiana tatum ' +
  'taylor teagan terrance terrell tessa thanh thao thea theo theodore thi thomas thu thuy tiana tiffany ' +
  'timothy titus tobias tomas tony trang travis trent trevor trinity tristan troy tuan tucker tunde tuyet ' +
  'tyler tyrone tyson uriel valentina valeria valerie vanessa varun vera veronica vicente victor victoria vihaan vikram ' +
  'vincent violet vivian vladimir vy wade walker walter warren waylon wei wesley weston whitney william willow ' +
  'woo wyatt xavier xia xiao ximena xin xochitl yahir yamileth yan yang yara yaretzi yasmin yaw ' +
  'yeon yesenia ying yolanda yoon young youssef yu yui yuki yulia yun yusuf yuto yvette zachary ' +
  'zaid zainab zaire zane zara zariah zayden zeinab zhen zhi zion zoe zoey'
).split(' '));
// 1183 surnames
const NAME_LIST_LAST = new Set((
  'abbott abdullah abubakar acevedo acosta adams adeyemi adkins agarwal aguilar aguirre ahmadi ahmed ahn akana alexander ' +
  'alfaro ali allen allison alvarado alvarez andersen anderson andrade andrews anthony archer arellano arias armstrong arnold ' +
  'arroyo asante ashley atkins atkinson austin avalos avery avila ayala ayers aziz ba bailey baker baldwin ' +
  'ball ballard banerjee bangura banks barajas barber barker barnes barnett barr barrera barrett barron barry bartlett ' +
  'barton bass bates bauer bautista baxter bean beard beasley beck becker bell bello beltran bender benitez ' +
  'benjamin bennett benson bentley benton berg berger bernal bernard berry bhatt bianchi bishop black blackburn blackwell ' +
  'blair blake blanchard blankenship blevins boateng bond bonilla booker boone booth bose bowen bowers bowman boyd ' +
  'boyer boyle bradford bradley bradshaw brady brandt braun bravo brennan brewer bridges briggs brock brooks brown ' +
  'browning bruce bruno bryan bryant buchanan buck buckley bui bullock burch burgess burke burnett burns burton ' +
  'bush butler byrd cabrera cai cain calderon caldwell calhoun callahan camacho cameron campbell campos cannon cano ' +
  'cantrell cantu cao cardenas carey carlson carpenter carr carrillo carroll carson carter casey castaneda castillo castro ' +
  'cervantes chambers chan chandler chang chapman charles chase chatterjee chaudhary chavez chen cherry cho choi chopra ' +
  'christensen christian chung cisneros cisse clark clarke clay clayton clements cline cobb cochran coffey cohen cole ' +
  'coleman collier collins colombo colon combs compton conley conner conrad conteh conti contreras conway cook cooper ' +
  'copeland cordova corona correa cortes cortez costa cox craig crane crawford crosby cross cruz cuevas cummings ' +
  'cunningham curry curtis dalton dang daniel daniels das daugherty davenport david davidson davila davis dawson day ' +
  'dean decker dejesus delacruz delarosa deleon delgado deng dennis desai diallo diaz dickerson dickson dillon dinh ' +
  'dixon do dodson doherty dominguez donaldson dong donovan dorsey dougherty douglas doyle drake duarte dubois dudley ' +
  'duffy duke duncan dunlap dunn duong duran durham dyer eaton edwards elliott ellis ellison enriquez erickson ' +
  'eriksson escobar esparza espinosa espinoza esposito esquivel estes estrada evans everett eze farah farley farmer farrell ' +
  'faulkner felix feng ferguson fernandez fields figueroa finley fischer fisher fitzgerald fitzpatrick fleming fletcher flores flowers ' +
  'floyd flynn foley ford foster fowler fox francis franco frank franklin frazier frederick freeman friedman frost ' +
  'fry frye fuentes fuller gaines galindo gallagher gallegos gallo galvan gao garcia gardner garner garrett garrison ' +
  'garza gates gentry george ghosh gibbs gibson gilbert giles gill gillespie gilmore glass glenn glover golden ' +
  'gomez gonzales gonzalez goodman goodwin gordon gould graham grant graves gray greco green greene greer gregory ' +
  'griffin griffith grimes gross guerra guerrero guevara guo gupta gutierrez guzman ha haddad hahn hale haley ' +
  'hall hamilton hammond hampton han hancock hanna hansen hanson hardin harding hardy harmon harper harrell harrington ' +
  'harris harrison hart hartman harvey hassan hawkins hayashi hayden hayes haynes he heath hebert henderson hendricks ' +
  'hendrix henry hensley henson herman hernandez herrera herring hess hester hickman hicks higgins hill hines hinton ' +
  'ho hobbs hodge hodges hoffman hoffmann hogan holland holloway holmes holt hong hood hoover hopkins horn ' +
  'horne horton hosseini houston howard howe howell hu huang hubbard huber hudson huerta huff huffman hughes ' +
  'hull humphrey hunt hunter hurley hurst hussein hutchinson huynh hwang ibarra ibrahim ingram inoue ito ivanov ' +
  'iyer jackson jacobs jacobson james jang jaramillo jarvis jefferson jenkins jennings jensen jiang jimenez johansson johns ' +
  'johnson johnston jones jordan joseph joshi juarez jung kahale kahananui kamakana kamara kamau kane kang kapoor ' +
  'karimi kato kaur kavanagh kealoha keawe keita keith keller kelley kelly kemp kennedy kent kerr khan ' +
  'khoury kim kimura king kirby kirk klein kline knapp knight knox kobayashi koch kone koroma kowalczyk ' +
  'kowalski kramer krueger kumar kuznetsov kwon lam lamb lambert landry lane lang lara larsen larson laurent ' +
  'lawrence lawson le leach leal leblanc lee lefebvre leon leonard lester levy lewis li liang lim ' +
  'lin lindqvist lindsey little liu livingston lloyd logan long lopez love lowe lowery lozano lu lucas ' +
  'lucero lugo luna luo luu ly lynch lynn lyons ma macdonald macias mack madden maddox magana ' +
  'mahmoud mahoney mai maldonado malhotra malone mann manning mansour marin marino marks marquez marsh marshall martin ' +
  'martinez mason massey mata mathews mathis matsumoto matthews maxwell may mayer maynard mayo mays mbeki mcbride ' +
  'mccall mccann mccarthy mccarty mcclain mcclure mcconnell mccormick mccoy mccullough mcdaniel mcdonald mcdowell mcfarland mcgee mcgrath ' +
  'mcguire mcintosh mcintyre mckay mckee mckenzie mckinney mclaughlin mclean mcmahon mcmillan mcpherson meadows medina medrano mehta ' +
  'mejia melendez melton mendez mendoza menon mensah mercado merritt meyer meyers meza michael middleton miles miller ' +
  'mills miranda mitchell mohammadi molina monroe montes montgomery montoya moody moon moore mora morales moran moreau ' +
  'moreno morgan morozov morris morrison morrow morse morton moses mosley moss moyer mueller mukherjee mullen muller ' +
  'mullins munoz murillo murphy murray mwangi myers nair nakamura nakoa nash nasser nava navarro ndiaye neal ' +
  'nelson neumann newman newton ngo nguyen nichols nicholson nielsen nixon noble nolan norman norris norton novak ' +
  'novikov nowak nunez nwosu obi obrien ocallaghan ochoa oconnell oconnor odhiambo odom odonnell oh okafor okonkwo ' +
  'oliver olsen olson oneal oneil oneill orozco orr ortega ortiz osborne otieno owen owens owusu pace ' +
  'pacheco padilla page palacios palmer pan park parker parks parra parrish parsons patel patrick patterson patton ' +
  'paul payne pearson peck pedersen pena peng pennington peralta perez perkins perry peters petersen peterson petrov ' +
  'pham phan phelps phillips pierce pillai pineda pittman pitts pollard ponce poole pope popov porter portillo ' +
  'potter potts powell powers pratt preston price prince proctor pruitt pugh quinn quintana quintero rahimi rahman ' +
  'ramirez ramos ramsey randall randolph rangel rao rasmussen ray raymond reddy reed reese reeves reid reilly ' +
  'reyes reyna reynolds rhodes ricci rice rich richard richards richardson richmond richter riley rios rivas rivera ' +
  'rivers roach robbins roberson roberts robertson robinson robles rocha rodgers rodriguez rogers rojas rollins roman romano ' +
  'romero rosales rosario rosas rose ross rossi roth rowe rowland roy rubio ruiz rush russell russo ' +
  'ryan said saito salas salazar saleh salgado salinas sampson sanchez sanders sandoval sanford santana santiago santos ' +
  'sasaki saunders savage sawyer schaefer schmidt schmitt schneider schroeder schultz schulz schwartz scott sellers seo serrano ' +
  'sexton shaffer shah shannon sharma sharp shaw shelton shepard shepherd sheppard sherman shields shimizu shin short ' +
  'sierra silva simmons simon simpson sims singh singleton skinner sloan smirnov smith snow snyder sokolov solis ' +
  'solomon song sosa soto sow sparks spears spence spencer stafford stanley stanton stark steele stein stephens ' +
  'stephenson stevens stevenson stewart stokes stone stout strickland strong stuart suarez sullivan summers sun sutton suzuki ' +
  'swanson sweeney takahashi tanaka tang tanner tapia tate taylor terrell terry thomas thompson thornton tian todd ' +
  'torres toure townsend tran traore travis trejo trevino trinh trujillo truong tucker turner tyler underwood valdez ' +
  'valencia valentine valenzuela vance vang vargas vasquez vaughan vaughn vazquez vega velasquez velazquez velez ventura verma ' +
  'villa villalobos villanueva villarreal villegas vincent vo volkov vu vuong wade wagner walker wall wallace waller ' +
  'walls walsh walter walters walton wang ward ware warner warren washington watanabe waters watkins watson watts ' +
  'weaver webb weber webster weeks weiss welch wells west wheeler whitaker white whitehead whitney wiggins wilcox ' +
  'wiley wilkerson wilkins wilkinson williams williamson willis wilson winters wise wisniewski wolf wolfe wong wood woodard ' +
  'woods woodward wright wu wyatt xiao xie xiong xu yamada yamamoto yang yates yoder yoon york ' +
  'yoshida young yu yuan yusuf zamora zavala zeng zhang zheng zhou zhu zimmerman zimmermann zuniga'
).split(' '));
// 360 names that are also common English words
const COMMON_WORD_NAMES = new Set((
  'ace amber an angel april archer art ash aspen august autumn baker bandit banks basil bay ' +
  'bear bell best bill birch bishop black blaze bliss blue bob bond bonnie booker boss brandy ' +
  'briar brook brooks brown buck bud buddy bush buster candy cannon carpenter carter case cash cedar ' +
  'champ chance chandler charity chase cherry chip church clay cliff cole colt cook cooper coral cosmo ' +
  'crew cross crystal daisy dale dash dawn day deacon dean deb deck destiny do don dot ' +
  'dove drake drew duke dusty earl early easter eve faith fancy fern field fields finch fisher ' +
  'fleet fletcher flora ford forest fowler fox frank free frost fuller gage gale gardener gem ginger ' +
  'glass glen glory gold goldie good grace grant gray green grey gross guy ha hale hall ' +
  'han happy harbor hardy harmony hart hawk hazel heath heather hill ho holly honey honor hope ' +
  'horn house hung hunt hunter iris ivy jack jade jasper jay jewel jolly journey joy joyful ' +
  'judge june juniper justice kang kind king kit knight knox lady lake lamb lane lark laurel ' +
  'le legend li liberty lily lin little long lord love lu lucky ma magnolia mai major ' +
  'march marigold mark marks marsh marshall mason max may meadows melody mercy merit merry miles miller ' +
  'mills misty moss mount my myrtle nam nash nick noble north nova oak olive opal pace ' +
  'page paige park parks pat patience pearl pebble peck penny pepper pierce pike piper plant pope ' +
  'poppy porter potter power precious price prince princess prudence rain rains ranger raven ray rebel reed ' +
  'reeves reign rhodes rice rich rider river rivers rob robin rock rocky rod rose rosie rowe ' +
  'ruby ruger rush rusty sable saffron sage sailor saint sandy sawyer scooter scout serenity sexton sharp ' +
  'shepard shepherd ship short silver sky small snow song sonny south spark sparkle sparrow spear spring ' +
  'star stark sterling steward stone storm story strong sue summer sunny sunshine sweet swift tang tank ' +
  'tanner taylor thorn tiger tom topaz trinity trixie true tucker turner unique vale velvet verity vine ' +
  'violet wade walker walls ward ware weaver wells west white wild wilder will willow winter wise ' +
  'wolf wood woods wren wynn young zen ziggy'
).split(' '));
