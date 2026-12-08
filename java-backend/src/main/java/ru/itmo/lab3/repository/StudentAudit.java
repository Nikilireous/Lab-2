package ru.itmo.lab3.repository;

import jakarta.ejb.Stateless;
import jakarta.ejb.TransactionAttribute;
import jakarta.ejb.TransactionAttributeType;
import jakarta.json.bind.Jsonb;
import jakarta.json.bind.JsonbBuilder;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.util.UUID;
import ru.itmo.lab3.dto.StudentDto;

@Stateless
@TransactionAttribute(TransactionAttributeType.MANDATORY)
public class StudentAudit {
    @PersistenceContext(unitName = "students")
    private EntityManager em;

    public void record(String action, String actor, StudentDto before, StudentDto after) {
        String isuId = after != null ? after.isuId : before.isuId;
        try (Jsonb json = JsonbBuilder.create()) {
            int inserted = em.createNativeQuery("""
                INSERT INTO audit.student_event
                  (id, action, object_type, object_id, actor_id, actor, occurred_at, before_state, after_state)
                SELECT :id, :action, 'student', :isu, id, username, clock_timestamp(),
                       NULLIF(CAST(:before AS jsonb), 'null'), NULLIF(CAST(:after AS jsonb), 'null')
                FROM public.app_users WHERE username = :actor
                """)
                .setParameter("id", UUID.randomUUID())
                .setParameter("action", action)
                .setParameter("isu", isuId)
                .setParameter("actor", actor)
                .setParameter("before", before == null ? "null" : json.toJson(before))
                .setParameter("after", after == null ? "null" : json.toJson(after))
                .executeUpdate();
            if (inserted != 1) throw new IllegalStateException("Нет автора операции.");
        } catch (Exception error) {
            throw new IllegalStateException("Не удалось записать историю операции.", error);
        }
    }
}
