'use strict';

const { Op } = require('sequelize');
const { Project } = require('../../models');
const permissionsService = require('../../services/permissionsService');
const { ValidationError } = require('../../shared/errors');

const LOCAL_COVER = /^\/api\/uploads\/projects\/([A-Za-z0-9][A-Za-z0-9._-]*)$/;

// The stored file name of an uploaded cover, or null for an external URL
// or anything else that does not point at a plain file in uploads/projects.
function localCoverFilename(imageUrl) {
    if (typeof imageUrl !== 'string') return null;
    const match = imageUrl.match(LOCAL_COVER);
    return match ? match[1] : null;
}

// Who may read an uploaded cover is decided by the projects that use it
// (middleware/uploadsAccess.js), so pointing a project at a cover is only
// allowed for a fresh upload or a cover the caller can already see.
// Without this, a user could set another user's cover on their own project
// and read it, or delete it from disk by deleting that project.
async function assertCoverImageAssignable(userId, imageUrl, project = null) {
    if (!imageUrl) return;
    if (project && imageUrl === project.image_url) return;

    const filename = localCoverFilename(imageUrl);
    if (!filename) {
        if (imageUrl.includes('/uploads/')) {
            throw new ValidationError('Invalid project image.');
        }
        return;
    }

    const where = { image_url: imageUrl };
    if (project) where.id = { [Op.ne]: project.id };
    const others = await Project.findAll({
        where,
        attributes: ['uid'],
        raw: true,
    });
    for (const other of others) {
        const access = await permissionsService.getAccess(
            userId,
            'project',
            other.uid
        );
        if (access !== permissionsService.ACCESS.NONE) return;
    }
    if (others.length > 0) {
        throw new ValidationError('Invalid project image.');
    }
}

module.exports = { assertCoverImageAssignable, localCoverFilename };
