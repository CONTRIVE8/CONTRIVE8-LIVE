/**
 * Autocomplete for the skills field. This is only a convenience list: anything that passes validateSkill() can be added,
 * suggested or not, so specialised and brand-new skills are never blocked.
 */
export const SKILL_SUGGESTIONS: readonly string[] = [
  // software & data
  "JavaScript", "TypeScript", "Python", "Java", "C++", "C#", "C", "Go", "Rust", "Kotlin", "Swift", "PHP", "Ruby", "SQL", "NoSQL", "HTML", "CSS", "Tailwind CSS", "React", "Next.js", "Vue.js", "Angular", "Node.js", "Express.js",
  "Django", "Flask", "FastAPI", "Spring Boot", "REST APIs", "GraphQL", "MongoDB", "PostgreSQL", "MySQL", "Firebase", "Supabase", "Redis", "Docker", "Kubernetes", "Git", "GitHub", "Linux", "AWS", "Azure", "Google Cloud",
  "CI/CD", "DevOps", "Data Structures", "Algorithms", "Competitive Programming", "System Design", "Object-Oriented Programming", "Software Testing", "Cybersecurity", "Ethical Hacking", "Blockchain", "Web3", "Solidity",
  "Machine Learning", "Deep Learning", "Data Science", "Data Analysis", "Data Visualization", "Power BI", "Tableau", "Excel", "NLP", "Computer Vision", "TensorFlow", "PyTorch", "Pandas", "NumPy", "Prompt Engineering", "Generative AI",
  "Flutter", "React Native", "Android Development", "iOS Development", "Mobile App Development", "Web Development", "Full Stack Development", "Frontend Development", "Backend Development", "Game Development", "Unity", "IoT", "Embedded Systems", "Arduino", "Raspberry Pi", "Robotics",
  // design & creative
  "UI Design", "UX Design", "UX Research", "Product Design", "Figma", "Adobe Photoshop", "Adobe Illustrator", "Adobe Premiere Pro", "After Effects", "Graphic Design", "Branding", "Illustration", "Video Editing", "Motion Graphics", "Photography", "3D Modeling", "Blender", "Animation", "Content Creation", "Copywriting", "Creative Writing", "Storytelling",
  // business & startup
  "Entrepreneurship", "Startup Strategy", "Business Development", "Business Strategy", "Business Analysis", "Product Management", "Project Management", "Market Research", "Marketing", "Digital Marketing", "Social Media Marketing", "SEO", "Content Marketing", "Email Marketing", "Growth Hacking", "Brand Strategy",
  "Sales", "Negotiation", "Customer Discovery", "Customer Support", "Financial Modeling", "Financial Analysis", "Accounting", "Fundraising", "Pitching", "Pitch Deck Design", "Business Planning", "Operations Management", "Supply Chain", "Agile", "Scrum", "Lean Startup", "Design Thinking", "Analytics", "A/B Testing",
  // people skills
  "Public Speaking", "Communication", "Leadership", "Teamwork", "Team Management", "Problem Solving", "Critical Thinking", "Time Management", "Event Management", "Community Building", "Networking", "Mentoring", "Teaching", "Research", "Technical Writing", "Presentation Skills", "Emotional Intelligence", "Conflict Resolution", "Decision Making", "Adaptability", "Volunteering", "Fundraising Events", "Sponsorship Outreach",
  // domain
  "Healthcare", "EdTech", "FinTech", "AgriTech", "CleanTech", "Sustainability", "Law", "Policy Research", "Economics", "Psychology", "Biology", "Chemistry", "Physics", "Mathematics", "Statistics", "Electronics", "Mechanical Design", "CAD", "AutoCAD", "SolidWorks",
];

const norm = (s: string) => s.toLocaleLowerCase().replace(/\s+/g, " ").trim();

/** Up to `limit` suggestions that start with / contain what was typed, skipping skills already chosen. */
export function suggestSkills(query: string, chosen: readonly string[], limit = 6): string[] {
  const q = norm(query.split(/[,;\n]/).pop() ?? "");
  if (q.length < 1) return [];
  const have = new Set(chosen.map(norm));
  const starts: string[] = [], contains: string[] = [];
  for (const s of SKILL_SUGGESTIONS) {
    const n = norm(s);
    if (have.has(n) || n === q) continue;
    if (n.startsWith(q)) starts.push(s);
    else if (q.length >= 2 && n.split(/[\s./-]+/).some((w) => w.startsWith(q))) contains.push(s);
  }
  return [...starts, ...contains].slice(0, limit);
}

/** A few good starting points to show before anything is typed. */
export const STARTER_SKILLS: readonly string[] = ["Python", "JavaScript", "React", "UI Design", "Public Speaking", "Leadership", "Data Analysis", "Marketing"];
